import prisma from '../config/database';
import { PUBLIC_USER_SELECT, PublicUser } from '../types';

export interface UserRecord {
  id: string;
  email: string;
  name: string;
  passwordHash: string;
  createdAt: Date;
}

export interface CreateUserData {
  email: string;
  name: string;
  passwordHash: string;
}

export async function findUserByEmail(email: string): Promise<UserRecord | null> {
  return prisma.user.findUnique({ where: { email } });
}

export async function createUser(data: CreateUserData): Promise<UserRecord> {
  return prisma.user.create({ data });
}

export async function findAllPublicUsers(): Promise<PublicUser[]> {
  return prisma.user.findMany({
    select: PUBLIC_USER_SELECT,
    orderBy: { name: 'asc' },
  });
}

export async function findPublicUserById(id: string): Promise<PublicUser | null> {
  return prisma.user.findUnique({
    where: { id },
    select: PUBLIC_USER_SELECT,
  });
}
