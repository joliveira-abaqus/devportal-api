import redis from '../config/redis';
import { badRequest, forbidden, notFound } from '../middleware/error.middleware';
import { createRequestEvent } from '../repositories/request-event.repository';
import {
  createRequestRecord,
  findRequestById,
  findRequestByIdWithAssignee,
  findRequestByIdWithEvents,
  findRequestsPage,
  updateRequestRecord,
} from '../repositories/request.repository';
import {
  CreateRequestInput,
  ERROR_CODES,
  ListRequestsFilters,
  ListRequestsQuery,
  PaginatedResult,
  PublicUser,
  REQUEST_STATUSES,
  REQUEST_STATUS_TRANSITIONS,
  RequestDTO,
  RequestStatus,
  RequestWithEventsDTO,
  UpdateRequestInput,
} from '../types';
import { notifyDelegation } from './delegation-webhook.service';
import { sendToQueue } from './queue.service';
import { findPublicUserById } from './user.service';

export type { ListRequestsFilters };

const CACHE_KEY_REQUESTS = 'requests:list';
const CACHE_TTL = 300; // 5 minutos

function isRequestStatus(value: string): value is RequestStatus {
  return (REQUEST_STATUSES as readonly string[]).includes(value);
}

function isPaginatedRequestResult(value: unknown): value is PaginatedResult<RequestDTO> {
  return (
    typeof value === 'object' &&
    value !== null &&
    'data' in value &&
    Array.isArray(value.data) &&
    'nextCursor' in value &&
    (value.nextCursor === null || typeof value.nextCursor === 'string')
  );
}

function resolveUserFilter(value: string | undefined, currentUserId: string): string | undefined {
  if (!value) {
    return undefined;
  }
  return value === 'me' ? currentUserId : value;
}

export function resolveListRequestsFilters(
  query: Pick<ListRequestsQuery, 'author' | 'assignee'>,
  currentUserId: string,
): ListRequestsFilters {
  return {
    authorId: resolveUserFilter(query.author, currentUserId),
    assigneeId: resolveUserFilter(query.assignee, currentUserId),
  };
}

function validateStatusTransition(currentStatus: string, nextStatus: string): void {
  if (!isRequestStatus(nextStatus)) {
    throw badRequest(`Status inválido: ${nextStatus}`, ERROR_CODES.INVALID_STATUS);
  }

  const allowed = isRequestStatus(currentStatus)
    ? REQUEST_STATUS_TRANSITIONS[currentStatus]
    : undefined;
  if (!allowed || !allowed.includes(nextStatus)) {
    throw badRequest(
      `Transição de status não permitida: ${currentStatus} -> ${nextStatus}`,
      ERROR_CODES.INVALID_TRANSITION,
    );
  }
}

export async function listRequests(
  cursor?: string,
  limit = 20,
  filters: ListRequestsFilters = {},
): Promise<PaginatedResult<RequestDTO>> {
  const filterKey = `author=${filters.authorId || '*'}:assignee=${filters.assigneeId || '*'}`;
  const cacheKey = `${CACHE_KEY_REQUESTS}:${filterKey}:${cursor || 'start'}:${limit}`;

  const cached = await redis.get(cacheKey);
  if (cached) {
    const parsed: unknown = JSON.parse(cached);
    if (isPaginatedRequestResult(parsed)) {
      return parsed;
    }
  }

  const requests = await findRequestsPage({ filters, cursor, limit });

  const hasMore = requests.length > limit;
  const data = hasMore ? requests.slice(0, limit) : requests;
  const nextCursor = hasMore ? data[data.length - 1].id : null;

  const result: PaginatedResult<RequestDTO> = { data, nextCursor };
  await redis.setex(cacheKey, CACHE_TTL, JSON.stringify(result));

  return result;
}

export async function getRequestById(id: string): Promise<RequestWithEventsDTO> {
  const request = await findRequestByIdWithEvents(id);

  if (!request) {
    throw notFound('Solicitação não encontrada.', ERROR_CODES.NOT_FOUND);
  }

  return request;
}

export async function createRequest(input: CreateRequestInput): Promise<RequestDTO> {
  const assignee = input.assigneeId ? await findAssigneeOrThrow(input.assigneeId) : null;

  const request = await createRequestRecord({
    title: input.title,
    description: input.description,
    type: input.type,
    authorId: input.authorId,
    attachmentS3: input.attachmentS3,
    assigneeId: assignee?.id ?? null,
  });

  await createRequestEvent({
    requestId: request.id,
    eventType: 'status_change',
    payload: { from: null, to: 'pending' },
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
  } catch (err: unknown) {
    console.error('Falha ao enviar mensagem para SQS:', err);
  }

  return request;
}

export async function updateRequest(id: string, input: UpdateRequestInput): Promise<RequestDTO> {
  const existing = await findRequestById(id);
  if (!existing) {
    throw notFound('Solicitação não encontrada.', ERROR_CODES.NOT_FOUND);
  }

  if (input.status) {
    validateStatusTransition(existing.status, input.status);
  }

  const updated = await updateRequestRecord(id, {
    ...(input.status ? { status: input.status } : {}),
    ...(input.prUrl !== undefined ? { prUrl: input.prUrl } : {}),
  });

  if (input.status) {
    await createRequestEvent({
      requestId: id,
      eventType: 'status_change',
      payload: { from: existing.status, to: input.status },
    });
  }

  if (input.prUrl) {
    await createRequestEvent({
      requestId: id,
      eventType: 'pr_linked',
      payload: { prUrl: input.prUrl },
    });
  }

  await invalidateCache();

  return updated;
}

export async function assignRequest(
  id: string,
  assigneeId: string | null,
  actorId: string,
): Promise<RequestDTO> {
  const existing = await findRequestByIdWithAssignee(id);
  if (!existing) {
    throw notFound('Solicitação não encontrada.', ERROR_CODES.NOT_FOUND);
  }

  if (existing.authorId !== actorId && existing.assigneeId !== actorId) {
    throw forbidden(
      'Apenas o autor ou o responsável atual podem delegar esta solicitação.',
      ERROR_CODES.FORBIDDEN,
    );
  }

  const assignee = assigneeId ? await findAssigneeOrThrow(assigneeId) : null;

  const updated = await updateRequestRecord(id, {
    assigneeId: assignee?.id ?? null,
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
    throw badRequest('Usuário responsável não encontrado.', ERROR_CODES.INVALID_ASSIGNEE);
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
  await createRequestEvent({
    requestId,
    eventType: 'assigned',
    payload: { from: toEventUser(from), to: toEventUser(to), by: toEventUser(by) },
  });
}

async function invalidateCache(): Promise<void> {
  const keys = await redis.keys(`${CACHE_KEY_REQUESTS}:*`);
  if (keys.length > 0) {
    await redis.del(...keys);
  }
}
