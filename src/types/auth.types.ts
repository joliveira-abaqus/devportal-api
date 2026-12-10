import { z } from 'zod';
import { PublicUser } from './user.types';

export interface AuthPayload {
  userId: string;
  email: string;
}

export const registerSchema = z.object({
  email: z.string().email('Email inválido.'),
  name: z.string().min(2, 'Nome deve ter no mínimo 2 caracteres.'),
  password: z.string().min(8, 'Senha deve ter no mínimo 8 caracteres.'),
});

export const loginSchema = z.object({
  email: z.string().email('Email inválido.'),
  password: z.string().min(1, 'Senha é obrigatória.'),
});

export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;

export interface AuthResult {
  user: PublicUser;
  token: string;
}

export interface LogoutResponse {
  message: string;
}
