import { Request, Response, NextFunction } from 'express';
import { listUsers } from '../services/user.service';

export async function list(_req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const users = await listUsers();
    res.json({ data: users });
  } catch (error) {
    next(error);
  }
}
