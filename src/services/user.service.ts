import {
  findAllPublicUsers,
  findPublicUserById as findPublicUserByIdRepo,
} from '../repositories/user.repository';
import { PUBLIC_USER_SELECT, PublicUser } from '../types';

export { PUBLIC_USER_SELECT };
export type { PublicUser };

export async function listUsers(): Promise<PublicUser[]> {
  return findAllPublicUsers();
}

export async function findPublicUserById(id: string): Promise<PublicUser | null> {
  return findPublicUserByIdRepo(id);
}
