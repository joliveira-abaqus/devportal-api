import { z } from 'zod';
import { paginationQuerySchema } from './api';
import { PublicUser } from './user.types';

export const REQUEST_TYPES = ['bug_fix', 'feature', 'migration'] as const;
export type RequestType = (typeof REQUEST_TYPES)[number];

export const REQUEST_STATUSES = ['pending', 'in_progress', 'review', 'done', 'failed'] as const;
export type RequestStatus = (typeof REQUEST_STATUSES)[number];

export const REQUEST_STATUS_TRANSITIONS: Record<RequestStatus, readonly RequestStatus[]> = {
  pending: ['in_progress', 'failed'],
  in_progress: ['review', 'failed'],
  review: ['done', 'failed'],
  done: [],
  failed: [],
};

export const createRequestSchema = z.object({
  title: z.string().min(3, 'Título deve ter no mínimo 3 caracteres.'),
  description: z.string().min(10, 'Descrição deve ter no mínimo 10 caracteres.'),
  type: z.enum(REQUEST_TYPES, {
    error: 'Tipo deve ser bug_fix, feature ou migration.',
  }),
  attachmentS3: z.string().optional(),
  assigneeId: z.string().min(1, 'Responsável inválido.').nullable().optional(),
});

export const updateRequestSchema = z.object({
  status: z
    .enum(REQUEST_STATUSES, {
      error: 'Status inválido.',
    })
    .optional(),
  prUrl: z.string().url('URL do PR inválida.').optional(),
});

export const assignRequestSchema = z.object({
  assigneeId: z.string().min(1, 'Responsável inválido.').nullable(),
});

export const listRequestsQuerySchema = paginationQuerySchema.extend({
  author: z.string().min(1).optional(),
  assignee: z.string().min(1).optional(),
});

export type CreateRequestBody = z.infer<typeof createRequestSchema>;

export interface CreateRequestInput extends CreateRequestBody {
  authorId: string;
}

export type UpdateRequestInput = z.infer<typeof updateRequestSchema>;
export type AssignRequestInput = z.infer<typeof assignRequestSchema>;
export type ListRequestsQuery = z.infer<typeof listRequestsQuerySchema>;

export interface ListRequestsFilters {
  authorId?: string;
  assigneeId?: string;
}

export interface RequestEventDTO {
  id: string;
  requestId: string;
  eventType: string;
  payload: unknown;
  createdAt: Date;
}

export interface RequestDTO {
  id: string;
  title: string;
  description: string;
  type: string;
  status: string;
  prUrl: string | null;
  attachmentS3: string | null;
  authorId: string;
  author: PublicUser;
  assigneeId: string | null;
  assignee: PublicUser | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface RequestWithEventsDTO extends RequestDTO {
  events: RequestEventDTO[];
}

export const queueMessageSchema = z.object({
  requestId: z.string().min(1, 'requestId é obrigatório.'),
  type: z.string().min(1, 'type é obrigatório.'),
  title: z.string().min(1, 'title é obrigatório.'),
  authorId: z.string().min(1, 'authorId é obrigatório.'),
});

export type QueueMessage = z.infer<typeof queueMessageSchema>;

export interface DelegatedRequest {
  id: string;
  title: string;
  author: PublicUser | null;
  assignee: PublicUser | null;
}

export interface DelegationWebhookPayload {
  action: 'delegated';
  requestId: string;
  requestTitle: string;
  assigneeEmail: string;
  assigneeName: string;
  authorName: string | null;
  appUrl: string | null;
}
