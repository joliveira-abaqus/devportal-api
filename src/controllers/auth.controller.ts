import { CookieOptions, NextFunction, Request, Response } from 'express';
import { env } from '../config/env';
import { loginUser, registerUser } from '../services/auth.service';
import {
  LogoutResponse,
  loginSchema,
  registerSchema,
  sendCreated,
  sendSuccess,
} from '../types';

const AUTH_COOKIE_NAME = 'token';
const AUTH_COOKIE_MAX_AGE_MS = 24 * 60 * 60 * 1000; // 24h

function getAuthCookieOptions(): CookieOptions {
  return {
    httpOnly: true,
    secure: env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: AUTH_COOKIE_MAX_AGE_MS,
  };
}

export async function register(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const input = registerSchema.parse(req.body);
    const result = await registerUser(input);

    res.cookie(AUTH_COOKIE_NAME, result.token, getAuthCookieOptions());
    sendCreated(res, result.user);
  } catch (error: unknown) {
    next(error);
  }
}

export async function login(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const input = loginSchema.parse(req.body);
    const result = await loginUser(input);

    res.cookie(AUTH_COOKIE_NAME, result.token, getAuthCookieOptions());
    sendSuccess(res, result.user);
  } catch (error: unknown) {
    next(error);
  }
}

export function logout(_req: Request, res: Response): void {
  res.clearCookie(AUTH_COOKIE_NAME, { path: '/' });
  const response: LogoutResponse = { message: 'Logout realizado com sucesso.' };
  sendSuccess(res, response);
}
