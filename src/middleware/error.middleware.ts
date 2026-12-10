import { Request, Response, NextFunction } from 'express';
import { ZodError } from 'zod';
import { ERROR_CODES, ErrorCode, ValidationIssue, sendError } from '../types';

export { ERROR_CODES };
export type { ErrorCode };

export class AppError extends Error {
  public statusCode?: number;
  public code?: ErrorCode | string;
  public details?: ValidationIssue[];

  constructor(
    message: string,
    statusCode = 500,
    code: ErrorCode | string = ERROR_CODES.INTERNAL_ERROR,
    details?: ValidationIssue[],
  ) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export function isAppError(err: unknown): err is AppError {
  if (err instanceof AppError) {
    return true;
  }
  return err instanceof Error && ('statusCode' in err || 'code' in err);
}

export function createAppError(
  message: string,
  statusCode: number,
  code: ErrorCode | string,
  details?: ValidationIssue[],
): AppError {
  return new AppError(message, statusCode, code, details);
}

export function badRequest(
  message: string,
  code: ErrorCode | string = ERROR_CODES.VALIDATION_ERROR,
  details?: ValidationIssue[],
): AppError {
  return new AppError(message, 400, code, details);
}

export function unauthorized(
  message = 'Não autorizado.',
  code: ErrorCode | string = ERROR_CODES.UNAUTHORIZED,
): AppError {
  return new AppError(message, 401, code);
}

export function forbidden(
  message = 'Acesso negado.',
  code: ErrorCode | string = ERROR_CODES.FORBIDDEN,
): AppError {
  return new AppError(message, 403, code);
}

export function notFound(
  message = 'Recurso não encontrado.',
  code: ErrorCode | string = ERROR_CODES.NOT_FOUND,
): AppError {
  return new AppError(message, 404, code);
}

export function errorMiddleware(
  err: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction,
): void {
  if (err instanceof ZodError) {
    const details: ValidationIssue[] = err.issues.map((issue) => ({
      field: issue.path.map(String).join('.'),
      message: issue.message,
    }));
    console.error(`[ERROR] 400 - ${ERROR_CODES.VALIDATION_ERROR}: Erro de validação.`, err.stack);
    sendError(res, 400, 'Erro de validação.', ERROR_CODES.VALIDATION_ERROR, details);
    return;
  }

  if (isAppError(err)) {
    const statusCode = typeof err.statusCode === 'number' ? err.statusCode : 500;
    const code =
      typeof err.code === 'string' && err.code.length > 0 ? err.code : ERROR_CODES.INTERNAL_ERROR;
    const message = err.message || 'Erro interno do servidor.';

    console.error(`[ERROR] ${statusCode} - ${code}: ${message}`, err.stack);
    sendError(res, statusCode, message, code, err.details);
    return;
  }

  if (err instanceof Error) {
    const message = err.message || 'Erro interno do servidor.';
    console.error(`[ERROR] 500 - ${ERROR_CODES.INTERNAL_ERROR}: ${message}`, err.stack);
    sendError(res, 500, message, ERROR_CODES.INTERNAL_ERROR);
    return;
  }

  console.error(`[ERROR] 500 - ${ERROR_CODES.INTERNAL_ERROR}: Erro interno do servidor.`, err);
  sendError(res, 500, 'Erro interno do servidor.', ERROR_CODES.INTERNAL_ERROR);
}

export function notFoundMiddleware(_req: Request, res: Response): void {
  sendError(res, 404, 'Rota não encontrada.', ERROR_CODES.NOT_FOUND);
}
