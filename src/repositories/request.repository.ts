import prisma from '../config/database';
import {
  ListRequestsFilters,
  PUBLIC_USER_SELECT,
  PublicUser,
  RequestDTO,
  RequestStatus,
  RequestWithEventsDTO,
} from '../types';

export const REQUEST_RELATIONS_INCLUDE = {
  author: { select: PUBLIC_USER_SELECT },
  assignee: { select: PUBLIC_USER_SELECT },
} as const;

export interface RequestRecord {
  id: string;
  title: string;
  description: string;
  type: string;
  status: string;
  prUrl: string | null;
  attachmentS3: string | null;
  authorId: string;
  assigneeId: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface RequestWithAssignee extends RequestRecord {
  assignee: PublicUser | null;
}

export interface FindRequestsPageParams {
  filters: ListRequestsFilters;
  cursor?: string;
  limit: number;
}

export interface CreateRequestRecordData {
  title: string;
  description: string;
  type: string;
  authorId: string;
  attachmentS3?: string;
  assigneeId: string | null;
}

export interface UpdateRequestRecordData {
  status?: string;
  prUrl?: string;
  assigneeId?: string | null;
}

export async function findRequestsPage({
  filters,
  cursor,
  limit,
}: FindRequestsPageParams): Promise<RequestDTO[]> {
  return prisma.request.findMany({
    where: {
      ...(filters.authorId ? { authorId: filters.authorId } : {}),
      ...(filters.assigneeId ? { assigneeId: filters.assigneeId } : {}),
    },
    take: limit + 1,
    ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    orderBy: { createdAt: 'desc' },
    include: REQUEST_RELATIONS_INCLUDE,
  });
}

export async function findRequestById(id: string): Promise<RequestRecord | null> {
  return prisma.request.findUnique({ where: { id } });
}

export async function findRequestByIdWithEvents(id: string): Promise<RequestWithEventsDTO | null> {
  return prisma.request.findUnique({
    where: { id },
    include: {
      ...REQUEST_RELATIONS_INCLUDE,
      events: { orderBy: { createdAt: 'desc' } },
    },
  });
}

export async function findRequestByIdWithAssignee(
  id: string,
): Promise<RequestWithAssignee | null> {
  return prisma.request.findUnique({
    where: { id },
    include: { assignee: { select: PUBLIC_USER_SELECT } },
  });
}

export async function createRequestRecord(data: CreateRequestRecordData): Promise<RequestDTO> {
  return prisma.request.create({
    data,
    include: REQUEST_RELATIONS_INCLUDE,
  });
}

export async function updateRequestRecord(
  id: string,
  data: UpdateRequestRecordData,
): Promise<RequestDTO> {
  return prisma.request.update({
    where: { id },
    data,
    include: REQUEST_RELATIONS_INCLUDE,
  });
}

export async function updateRequestStatus(id: string, status: RequestStatus): Promise<void> {
  await prisma.request.update({
    where: { id },
    data: { status },
  });
}
