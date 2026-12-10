import { Request, Response, NextFunction } from 'express';
import {
  listRequests,
  getRequestById,
  createRequest,
  updateRequest,
  assignRequest,
  ListRequestsFilters,
} from '../services/request.service';

function resolveUserFilter(value: unknown, currentUserId: string): string | undefined {
  if (typeof value !== 'string' || value.length === 0) return undefined;
  return value === 'me' ? currentUserId : value;
}

export async function list(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const cursor = req.query.cursor as string | undefined;
    const limit = req.query.limit ? parseInt(req.query.limit as string, 10) : 20;
    const currentUserId = req.user!.userId;
    const filters: ListRequestsFilters = {
      authorId: resolveUserFilter(req.query.author, currentUserId),
      assigneeId: resolveUserFilter(req.query.assignee, currentUserId),
    };
    const result = await listRequests(cursor, limit, filters);
    res.json({ data: result.data, nextCursor: result.nextCursor });
  } catch (error) {
    next(error);
  }
}

export async function getById(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const id = req.params.id as string;
    const request = await getRequestById(id);
    res.json({ data: request });
  } catch (error) {
    next(error);
  }
}

export async function create(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { title, description, type, attachmentS3, assigneeId } = req.body;
    const authorId = req.user!.userId;
    const request = await createRequest({
      title,
      description,
      type,
      authorId,
      attachmentS3,
      assigneeId,
    });
    res.status(201).json({ data: request });
  } catch (error) {
    next(error);
  }
}

export async function update(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { status, prUrl } = req.body;
    const id = req.params.id as string;
    const request = await updateRequest(id, { status, prUrl });
    res.json({ data: request });
  } catch (error) {
    next(error);
  }
}

export async function assign(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const id = req.params.id as string;
    const { assigneeId } = req.body as { assigneeId: string | null };
    const request = await assignRequest(id, assigneeId, req.user!.userId);
    res.json({ data: request });
  } catch (error) {
    next(error);
  }
}
