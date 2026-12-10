import { NextFunction, Request, Response } from 'express';
import { checkHealth } from '../services/health.service';
import { sendSuccess } from '../types';

export async function getHealth(
  _req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const { checks, healthy } = await checkHealth();
    sendSuccess(res, checks, healthy ? 200 : 503);
  } catch (error: unknown) {
    next(error);
  }
}
