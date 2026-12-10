import prisma from '../config/database';
import redis from '../config/redis';
import { sendToQueue } from './queue.service';
import { notifyDelegation } from './delegation-webhook.service';
import { PUBLIC_USER_SELECT, PublicUser, findPublicUserById } from './user.service';

const CACHE_KEY_REQUESTS = 'requests:list';
const CACHE_TTL = 300; // 5 minutos

const VALID_STATUSES = ['pending', 'in_progress', 'review', 'done', 'failed'] as const;
const VALID_TRANSITIONS: Record<string, string[]> = {
  pending: ['in_progress', 'failed'],
  in_progress: ['review', 'failed'],
  review: ['done', 'failed'],
  done: [],
  failed: [],
};

interface CreateRequestInput {
  title: string;
  description: string;
  type: string;
  authorId: string;
  attachmentS3?: string;
  assigneeId?: string | null;
}

export interface ListRequestsFilters {
  authorId?: string;
  assigneeId?: string;
}

const REQUEST_RELATIONS_INCLUDE = {
  author: { select: PUBLIC_USER_SELECT },
  assignee: { select: PUBLIC_USER_SELECT },
} as const;

type AppErrorInstance = Error & { statusCode: number; code: string };

function createAppError(message: string, statusCode: number, code: string): AppErrorInstance {
  const error = new Error(message) as AppErrorInstance;
  error.statusCode = statusCode;
  error.code = code;
  return error;
}

interface UpdateRequestInput {
  status?: string;
  prUrl?: string;
}

export async function listRequests(
  cursor?: string,
  limit = 20,
  filters: ListRequestsFilters = {},
): Promise<{ data: unknown[]; nextCursor: string | null }> {
  const filterKey = `author=${filters.authorId || '*'}:assignee=${filters.assigneeId || '*'}`;
  const cacheKey = `${CACHE_KEY_REQUESTS}:${filterKey}:${cursor || 'start'}:${limit}`;

  const cached = await redis.get(cacheKey);
  if (cached) {
    return JSON.parse(cached) as { data: unknown[]; nextCursor: string | null };
  }

  const requests = await prisma.request.findMany({
    where: {
      ...(filters.authorId ? { authorId: filters.authorId } : {}),
      ...(filters.assigneeId ? { assigneeId: filters.assigneeId } : {}),
    },
    take: limit + 1,
    ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    orderBy: { createdAt: 'desc' },
    include: REQUEST_RELATIONS_INCLUDE,
  });

  const hasMore = requests.length > limit;
  const data = hasMore ? requests.slice(0, limit) : requests;
  const nextCursor = hasMore ? data[data.length - 1].id : null;

  const result = { data, nextCursor };
  await redis.setex(cacheKey, CACHE_TTL, JSON.stringify(result));

  return result;
}

export async function getRequestById(id: string): Promise<unknown> {
  const request = await prisma.request.findUnique({
    where: { id },
    include: {
      ...REQUEST_RELATIONS_INCLUDE,
      events: { orderBy: { createdAt: 'desc' } },
    },
  });

  if (!request) {
    throw createAppError('Solicitação não encontrada.', 404, 'NOT_FOUND');
  }

  return request;
}

export async function createRequest(input: CreateRequestInput): Promise<unknown> {
  const assignee = input.assigneeId ? await findAssigneeOrThrow(input.assigneeId) : null;

  const request = await prisma.request.create({
    data: {
      title: input.title,
      description: input.description,
      type: input.type,
      authorId: input.authorId,
      attachmentS3: input.attachmentS3,
      assigneeId: assignee?.id ?? null,
    },
    include: REQUEST_RELATIONS_INCLUDE,
  });

  await prisma.requestEvent.create({
    data: {
      requestId: request.id,
      eventType: 'status_change',
      payload: { from: null, to: 'pending' },
    },
  });

  if (assignee) {
    await createAssignedEvent(request.id, null, assignee, request.author);
  }

  await invalidateCache();

  if (assignee) {
    notifyDelegation(request);
  }

  try {
    await sendToQueue({
      requestId: request.id,
      type: request.type,
      title: request.title,
      authorId: request.authorId,
    });
  } catch (err) {
    console.error('Falha ao enviar mensagem para SQS:', err);
  }

  return request;
}

export async function updateRequest(id: string, input: UpdateRequestInput): Promise<unknown> {
  const existing = await prisma.request.findUnique({ where: { id } });
  if (!existing) {
    throw createAppError('Solicitação não encontrada.', 404, 'NOT_FOUND');
  }

  if (input.status) {
    if (!VALID_STATUSES.includes(input.status as (typeof VALID_STATUSES)[number])) {
      const error = new Error(`Status inválido: ${input.status}`) as Error & {
        statusCode: number;
        code: string;
      };
      error.statusCode = 400;
      error.code = 'INVALID_STATUS';
      throw error;
    }

    const allowed = VALID_TRANSITIONS[existing.status];
    if (!allowed || !allowed.includes(input.status)) {
      const error = new Error(
        `Transição de status não permitida: ${existing.status} -> ${input.status}`,
      ) as Error & { statusCode: number; code: string };
      error.statusCode = 400;
      error.code = 'INVALID_TRANSITION';
      throw error;
    }
  }

  const updated = await prisma.request.update({
    where: { id },
    data: {
      ...(input.status ? { status: input.status } : {}),
      ...(input.prUrl !== undefined ? { prUrl: input.prUrl } : {}),
    },
    include: REQUEST_RELATIONS_INCLUDE,
  });

  if (input.status) {
    await prisma.requestEvent.create({
      data: {
        requestId: id,
        eventType: 'status_change',
        payload: { from: existing.status, to: input.status },
      },
    });
  }

  if (input.prUrl) {
    await prisma.requestEvent.create({
      data: {
        requestId: id,
        eventType: 'pr_linked',
        payload: { prUrl: input.prUrl },
      },
    });
  }

  await invalidateCache();

  return updated;
}

export async function assignRequest(
  id: string,
  assigneeId: string | null,
  actorId: string,
): Promise<unknown> {
  const existing = await prisma.request.findUnique({
    where: { id },
    include: { assignee: { select: PUBLIC_USER_SELECT } },
  });
  if (!existing) {
    throw createAppError('Solicitação não encontrada.', 404, 'NOT_FOUND');
  }

  if (existing.authorId !== actorId && existing.assigneeId !== actorId) {
    throw createAppError(
      'Apenas o autor ou o responsável atual podem delegar esta solicitação.',
      403,
      'FORBIDDEN',
    );
  }

  const assignee = assigneeId ? await findAssigneeOrThrow(assigneeId) : null;

  const updated = await prisma.request.update({
    where: { id },
    data: { assigneeId: assignee?.id ?? null },
    include: REQUEST_RELATIONS_INCLUDE,
  });

  const assigneeChanged = existing.assigneeId !== (assignee?.id ?? null);
  if (assigneeChanged) {
    const actor = await findPublicUserById(actorId);
    await createAssignedEvent(id, existing.assignee, assignee, actor);
  }

  await invalidateCache();

  if (assignee && assigneeChanged) {
    notifyDelegation(updated);
  }

  return updated;
}

async function findAssigneeOrThrow(assigneeId: string): Promise<PublicUser> {
  const assignee = await findPublicUserById(assigneeId);
  if (!assignee) {
    throw createAppError('Usuário responsável não encontrado.', 400, 'INVALID_ASSIGNEE');
  }
  return assignee;
}

function toEventUser(user: PublicUser | null): { id: string; name: string } | null {
  return user ? { id: user.id, name: user.name } : null;
}

async function createAssignedEvent(
  requestId: string,
  from: PublicUser | null,
  to: PublicUser | null,
  by: PublicUser | null,
): Promise<void> {
  await prisma.requestEvent.create({
    data: {
      requestId,
      eventType: 'assigned',
      payload: { from: toEventUser(from), to: toEventUser(to), by: toEventUser(by) },
    },
  });
}

async function invalidateCache(): Promise<void> {
  const keys = await redis.keys(`${CACHE_KEY_REQUESTS}:*`);
  if (keys.length > 0) {
    await redis.del(...keys);
  }
}
