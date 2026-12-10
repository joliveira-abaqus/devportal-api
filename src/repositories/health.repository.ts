import prisma from '../config/database';
import redis from '../config/redis';

export async function pingDatabase(): Promise<void> {
  await prisma.$queryRaw`SELECT 1`;
}

export async function pingRedis(): Promise<void> {
  await redis.ping();
}
