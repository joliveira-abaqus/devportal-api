import { Response } from 'express';
import { z } from 'zod';
import { ApiErrorResponse, ErrorCode, ValidationIssue } from './errors';

export interface ApiSuccessResponse<T> {
  data: T;
}

export type ApiResponse<T> = ApiSuccessResponse<T> | ApiErrorResponse;

export interface PaginatedResult<T> {
  data: T[];
  nextCursor: string | null;
}

export const paginationQuerySchema = z.object({
  cursor: z.string().min(1, 'Cursor inválido.').optional(),
  limit: z.coerce
    .number()
    .int('Limit deve ser um número inteiro.')
    .min(1, 'Limit mínimo é 1.')
    .max(100, 'Limit máximo é 100.')
    .default(20),
});

export type PaginationQuery = z.infer<typeof paginationQuerySchema>;

export function sendSuccess<T>(res: Response, data: T, statusCode = 200): void {
  const body: ApiSuccessResponse<T> = { data };
  res.status(statusCode).json(body);
}

export function sendCreated<T>(res: Response, data: T): void {
  sendSuccess(res, data, 201);
}

export function sendPaginated<T>(
  res: Response,
  result: PaginatedResult<T>,
  statusCode = 200,
): void {
  res.status(statusCode).json({
    data: result.data,
    nextCursor: result.nextCursor,
  });
}

export function sendError(
  res: Response,
  statusCode: number,
  message: string,
  code: ErrorCode | string,
  details?: ValidationIssue[],
): void {
  const body: ApiErrorResponse = {
    error: {
      message,
      code,
      ...(details !== undefined ? { details } : {}),
    },
  };
  res.status(statusCode).json(body);
}
