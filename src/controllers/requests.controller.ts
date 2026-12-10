import { NextFunction, Request, Response } from 'express';
import { badRequest, unauthorized } from '../middleware/error.middleware';
import {
  assignRequest,
  createRequest,
  getRequestById,
  listRequests,
  resolveListRequestsFilters,
  updateRequest,
} from '../services/request.service';
import {
  assignRequestSchema,
  createRequestSchema,
  listRequestsQuerySchema,
  sendCreated,
  sendPaginated,
  sendSuccess,
  updateRequestSchema,
} from '../types';

function getAuthenticatedUserId(req: Request): string {
  const userId = req.user?.userId;
  if (!userId) {
    throw unauthorized();
  }
  return userId;
}

function getRouteParam(req: Request, name: string): string {
  const value = req.params[name];
  if (typeof value !== 'string' || value.length === 0) {
    throw badRequest(`Parâmetro de rota inválido: ${name}.`);
  }
  return value;
}

export async function list(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const query = listRequestsQuerySchema.parse(req.query);
    const currentUserId = getAuthenticatedUserId(req);
    const filters = resolveListRequestsFilters(query, currentUserId);
    const result = await listRequests(query.cursor, query.limit, filters);
    sendPaginated(res, result);
  } catch (error: unknown) {
    next(error);
  }
}

export async function getById(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const id = getRouteParam(req, 'id');
    const request = await getRequestById(id);
    sendSuccess(res, request);
  } catch (error: unknown) {
    next(error);
  }
}

export async function create(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const body = createRequestSchema.parse(req.body);
    const authorId = getAuthenticatedUserId(req);
    const request = await createRequest({
      ...body,
      authorId,
    });
    sendCreated(res, request);
  } catch (error: unknown) {
    next(error);
  }
}

export async function update(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const id = getRouteParam(req, 'id');
    const body = updateRequestSchema.parse(req.body);
    const request = await updateRequest(id, body);
    sendSuccess(res, request);
  } catch (error: unknown) {
    next(error);
  }
}

export async function assign(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const id = getRouteParam(req, 'id');
    const { assigneeId } = assignRequestSchema.parse(req.body);
    const actorId = getAuthenticatedUserId(req);
    const request = await assignRequest(id, assigneeId, actorId);
    sendSuccess(res, request);
  } catch (error: unknown) {
    next(error);
  }
}
