import prisma from '../config/database';

export interface PublicUser {
  id: string;
  name: string;
  email: string;
}

export const PUBLIC_USER_SELECT = { id: true, name: true, email: true } as const;

export async function listUsers(): Promise<PublicUser[]> {
  return prisma.user.findMany({
    select: PUBLIC_USER_SELECT,
    orderBy: { name: 'asc' },
  });
}

export async function findPublicUserById(id: string): Promise<PublicUser | null> {
  return prisma.user.findUnique({ where: { id }, select: PUBLIC_USER_SELECT });
}
