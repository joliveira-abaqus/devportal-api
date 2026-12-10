import { NextFunction, Request, Response } from 'express';
import { listUsers } from '../services/user.service';
import { sendSuccess } from '../types';

export async function list(_req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const users = await listUsers();
    sendSuccess(res, users);
  } catch (error: unknown) {
    next(error);
  }
}
