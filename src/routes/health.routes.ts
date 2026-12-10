import { Router, Request, Response } from 'express';
import prisma from '../config/database';
import redis from '../config/redis';
import { HealthStatus, sendSuccess } from '../types';

const router = Router();

router.get('/health', async (_req: Request, res: Response): Promise<void> => {
  const checks: HealthStatus = {
    api: 'ok',
    database: 'unknown',
    redis: 'unknown',
  };

  try {
    await prisma.$queryRaw`SELECT 1`;
    checks.database = 'ok';
  } catch (err: unknown) {
    console.error('Health check falhou no banco de dados:', err);
    checks.database = 'error';
  }

  try {
    await redis.ping();
    checks.redis = 'ok';
  } catch (err: unknown) {
    console.error('Health check falhou no Redis:', err);
    checks.redis = 'error';
  }

  const allOk = Object.values(checks).every((v) => v === 'ok');
  sendSuccess(res, checks, allOk ? 200 : 503);
});

export default router;
