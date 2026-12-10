import { Request, Response, NextFunction } from 'express';
import { z, ZodError } from 'zod';
import {
  errorMiddleware,
  notFoundMiddleware,
  AppError,
  ERROR_CODES,
  isAppError,
  createAppError,
  badRequest,
  unauthorized,
  forbidden,
  notFound,
} from '../middleware/error.middleware';

describe('Error Middleware', () => {
  let mockReq: Partial<Request>;
  let mockRes: Partial<Response>;
  let mockNext: NextFunction;
  let statusFn: jest.Mock;
  let jsonFn: jest.Mock;

  beforeEach(() => {
    mockReq = {};
    jsonFn = jest.fn();
    statusFn = jest.fn().mockReturnValue({ json: jsonFn });
    mockRes = { status: statusFn } as Partial<Response>;
    mockNext = jest.fn();
  });

  it('deve responder com statusCode e code customizados', () => {
    const err: AppError = new Error('Recurso não encontrado.');
    err.statusCode = 404;
    err.code = 'NOT_FOUND';

    errorMiddleware(err, mockReq as Request, mockRes as Response, mockNext);

    expect(statusFn).toHaveBeenCalledWith(404);
    expect(jsonFn).toHaveBeenCalledWith({
      error: {
        message: 'Recurso não encontrado.',
        code: 'NOT_FOUND',
      },
    });
  });

  it('deve responder com 500 e INTERNAL_ERROR para erro genérico sem statusCode', () => {
    const err: AppError = new Error('Algo deu errado');

    errorMiddleware(err, mockReq as Request, mockRes as Response, mockNext);

    expect(statusFn).toHaveBeenCalledWith(500);
    expect(jsonFn).toHaveBeenCalledWith({
      error: {
        message: 'Algo deu errado',
        code: 'INTERNAL_ERROR',
      },
    });
  });

  it('deve responder com mensagem padrão quando o erro não tem mensagem', () => {
    const err: AppError = new Error();

    errorMiddleware(err, mockReq as Request, mockRes as Response, mockNext);

    expect(statusFn).toHaveBeenCalledWith(500);
    expect(jsonFn).toHaveBeenCalledWith({
      error: {
        message: 'Erro interno do servidor.',
        code: 'INTERNAL_ERROR',
      },
    });
  });

  it('deve responder 400 com VALIDATION_ERROR e details quando recebe ZodError', () => {
    const schema = z.object({ email: z.string().email('Email inválido.') });
    let zodErr: unknown;
    try {
      schema.parse({ email: 'invalido' });
    } catch (e: unknown) {
      zodErr = e;
    }

    expect(zodErr).toBeInstanceOf(ZodError);
    errorMiddleware(zodErr, mockReq as Request, mockRes as Response, mockNext);

    expect(statusFn).toHaveBeenCalledWith(400);
    expect(jsonFn).toHaveBeenCalledWith({
      error: {
        message: 'Erro de validação.',
        code: ERROR_CODES.VALIDATION_ERROR,
        details: [{ field: 'email', message: 'Email inválido.' }],
      },
    });
  });

  it('deve responder 500 quando recebe um valor desconhecido que não é Error', () => {
    errorMiddleware('erro-string', mockReq as Request, mockRes as Response, mockNext);

    expect(statusFn).toHaveBeenCalledWith(500);
    expect(jsonFn).toHaveBeenCalledWith({
      error: {
        message: 'Erro interno do servidor.',
        code: ERROR_CODES.INTERNAL_ERROR,
      },
    });
  });

  it('deve criar instâncias corretas pelos helpers e validar com isAppError', () => {
    const e1 = createAppError('Conflito', 400, ERROR_CODES.EMAIL_EXISTS);
    const e2 = badRequest('Inválido', ERROR_CODES.INVALID_STATUS);
    const e3 = unauthorized();
    const e4 = forbidden();
    const e5 = notFound();

    expect(isAppError(e1)).toBe(true);
    expect(e1.statusCode).toBe(400);
    expect(e1.code).toBe('EMAIL_EXISTS');

    expect(e2.statusCode).toBe(400);
    expect(e2.code).toBe('INVALID_STATUS');

    expect(e3.statusCode).toBe(401);
    expect(e3.code).toBe('UNAUTHORIZED');

    expect(e4.statusCode).toBe(403);
    expect(e4.code).toBe('FORBIDDEN');

    expect(e5.statusCode).toBe(404);
    expect(e5.code).toBe('NOT_FOUND');

    expect(isAppError(new Error('comum'))).toBe(false);
    expect(isAppError(null)).toBe(false);
  });

  it('notFoundMiddleware deve responder 404 com NOT_FOUND', () => {
    notFoundMiddleware(mockReq as Request, mockRes as Response);

    expect(statusFn).toHaveBeenCalledWith(404);
    expect(jsonFn).toHaveBeenCalledWith({
      error: {
        message: 'Rota não encontrada.',
        code: ERROR_CODES.NOT_FOUND,
      },
    });
  });
});
