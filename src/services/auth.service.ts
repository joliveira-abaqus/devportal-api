import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { env } from '../config/env';
import { badRequest, unauthorized } from '../middleware/error.middleware';
import { createUser, findUserByEmail, UserRecord } from '../repositories/user.repository';
import {
  AuthPayload,
  AuthResult,
  ERROR_CODES,
  LoginInput,
  PublicUser,
  RegisterInput,
} from '../types';

const BCRYPT_SALT_ROUNDS = 10;
const JWT_EXPIRES_IN = '24h';

function toPublicUser(user: UserRecord): PublicUser {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
  };
}

function signToken(payload: AuthPayload): string {
  return jwt.sign(payload, env.JWT_SECRET, {
    expiresIn: JWT_EXPIRES_IN,
  });
}

export async function registerUser(input: RegisterInput): Promise<AuthResult> {
  const existing = await findUserByEmail(input.email);
  if (existing) {
    throw badRequest('Email já cadastrado.', ERROR_CODES.EMAIL_EXISTS);
  }

  const passwordHash = await bcrypt.hash(input.password, BCRYPT_SALT_ROUNDS);

  const user = await createUser({
    email: input.email,
    name: input.name,
    passwordHash,
  });

  const token = signToken({ userId: user.id, email: user.email });

  return {
    user: toPublicUser(user),
    token,
  };
}

export async function loginUser(input: LoginInput): Promise<AuthResult> {
  const user = await findUserByEmail(input.email);
  if (!user) {
    throw unauthorized('Credenciais inválidas.', ERROR_CODES.INVALID_CREDENTIALS);
  }

  const isValid = await bcrypt.compare(input.password, user.passwordHash);
  if (!isValid) {
    throw unauthorized('Credenciais inválidas.', ERROR_CODES.INVALID_CREDENTIALS);
  }

  const token = signToken({ userId: user.id, email: user.email });

  return {
    user: toPublicUser(user),
    token,
  };
}
