import { Prisma } from '@prisma/client';
import prisma from '../config/database';

export interface CreateRequestEventData {
  requestId: string;
  eventType: string;
  payload: Prisma.InputJsonValue;
}

export async function createRequestEvent(data: CreateRequestEventData): Promise<void> {
  await prisma.requestEvent.create({ data });
}
