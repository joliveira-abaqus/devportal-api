import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { env } from '../config/env';
import { AuthPayload, ERROR_CODES, sendError } from '../types';

export type { AuthPayload };

function isAuthPayload(value: unknown): value is AuthPayload {
  return (
    typeof value === 'object' &&
    value !== null &&
    'userId' in value &&
    typeof value.userId === 'string' &&
    'email' in value &&
    typeof value.email === 'string'
  );
}

export function authMiddleware(req: Request, res: Response, next: NextFunction): void {
  const token = typeof req.cookies?.token === 'string' ? req.cookies.token : undefined;

  if (!token) {
    sendError(res, 401, 'Token não fornecido.', ERROR_CODES.UNAUTHORIZED);
    return;
  }

  try {
    const decoded: unknown = jwt.verify(token, env.JWT_SECRET);
    if (!isAuthPayload(decoded)) {
      sendError(res, 401, 'Token inválido ou expirado.', ERROR_CODES.UNAUTHORIZED);
      return;
    }
    req.user = decoded;
    next();
  } catch (err: unknown) {
    const reason = err instanceof Error ? err.message : 'erro desconhecido';
    console.warn(`Falha na verificação do token JWT: ${reason}`);
    sendError(res, 401, 'Token inválido ou expirado.', ERROR_CODES.UNAUTHORIZED);
  }
}
