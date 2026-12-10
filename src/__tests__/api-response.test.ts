import { Response } from 'express';
import {
  ERROR_CODES,
  sendSuccess,
  sendCreated,
  sendPaginated,
  sendError,
  paginationQuerySchema,
  listRequestsQuerySchema,
  createRequestSchema,
  updateRequestSchema,
  assignRequestSchema,
  registerSchema,
  loginSchema,
} from '../types';

describe('Helpers de resposta da API (src/types/api.ts)', () => {
  let mockRes: Partial<Response>;
  let statusFn: jest.Mock;
  let jsonFn: jest.Mock;

  beforeEach(() => {
    jsonFn = jest.fn();
    statusFn = jest.fn().mockReturnValue({ json: jsonFn });
    mockRes = { status: statusFn } as Partial<Response>;
  });

  it('sendSuccess deve responder 200 com { data } por padrão', () => {
    sendSuccess(mockRes as Response, { id: '1' });

    expect(statusFn).toHaveBeenCalledWith(200);
    expect(jsonFn).toHaveBeenCalledWith({ data: { id: '1' } });
  });

  it('sendSuccess deve aceitar statusCode customizado', () => {
    sendSuccess(mockRes as Response, { api: 'ok' }, 503);

    expect(statusFn).toHaveBeenCalledWith(503);
    expect(jsonFn).toHaveBeenCalledWith({ data: { api: 'ok' } });
  });

  it('sendCreated deve responder 201 com { data }', () => {
    sendCreated(mockRes as Response, { id: 'new-1' });

    expect(statusFn).toHaveBeenCalledWith(201);
    expect(jsonFn).toHaveBeenCalledWith({ data: { id: 'new-1' } });
  });

  it('sendPaginated deve responder 200 com { data, nextCursor }', () => {
    sendPaginated(mockRes as Response, { data: [{ id: '1' }], nextCursor: 'cursor-1' });

    expect(statusFn).toHaveBeenCalledWith(200);
    expect(jsonFn).toHaveBeenCalledWith({ data: [{ id: '1' }], nextCursor: 'cursor-1' });
  });

  it('sendError deve responder sem details quando não fornecido', () => {
    sendError(mockRes as Response, 404, 'Não encontrado.', ERROR_CODES.NOT_FOUND);

    expect(statusFn).toHaveBeenCalledWith(404);
    expect(jsonFn).toHaveBeenCalledWith({
      error: {
        message: 'Não encontrado.',
        code: 'NOT_FOUND',
      },
    });
  });

  it('sendError deve incluir details quando fornecido', () => {
    const details = [{ field: 'email', message: 'Email inválido.' }];
    sendError(mockRes as Response, 400, 'Erro de validação.', ERROR_CODES.VALIDATION_ERROR, details);

    expect(statusFn).toHaveBeenCalledWith(400);
    expect(jsonFn).toHaveBeenCalledWith({
      error: {
        message: 'Erro de validação.',
        code: 'VALIDATION_ERROR',
        details,
      },
    });
  });
});

describe('Schemas Zod centralizados (src/types)', () => {
  it('paginationQuerySchema deve aplicar default limit=20 e coagir string para número', () => {
    expect(paginationQuerySchema.parse({})).toEqual({ limit: 20 });
    expect(paginationQuerySchema.parse({ cursor: 'abc', limit: '10' })).toEqual({
      cursor: 'abc',
      limit: 10,
    });
    expect(() => paginationQuerySchema.parse({ limit: '0' })).toThrow();
    expect(() => paginationQuerySchema.parse({ limit: '101' })).toThrow();
  });

  it('listRequestsQuerySchema deve validar filtros e paginação', () => {
    const parsed = listRequestsQuerySchema.parse({
      cursor: 'req-1',
      limit: '15',
      author: 'me',
      assignee: 'user-2',
    });
    expect(parsed).toEqual({
      cursor: 'req-1',
      limit: 15,
      author: 'me',
      assignee: 'user-2',
    });
  });

  it('registerSchema e loginSchema devem validar entradas válidas', () => {
    expect(
      registerSchema.parse({
        email: 'user@devportal.local',
        name: 'Maria',
        password: 'Password123',
      }),
    ).toBeDefined();
    expect(
      loginSchema.parse({
        email: 'user@devportal.local',
        password: '123',
      }),
    ).toBeDefined();
  });

  it('createRequestSchema, updateRequestSchema e assignRequestSchema devem validar entradas válidas', () => {
    expect(
      createRequestSchema.parse({
        title: 'Corrigir bug',
        description: 'Descrição detalhada do bug encontrado.',
        type: 'bug_fix',
      }),
    ).toBeDefined();
    expect(
      updateRequestSchema.parse({
        status: 'in_progress',
        prUrl: 'https://github.com/org/repo/pull/10',
      }),
    ).toBeDefined();
    expect(assignRequestSchema.parse({ assigneeId: null })).toEqual({ assigneeId: null });
  });
});
