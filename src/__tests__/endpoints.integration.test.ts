import { PutObjectCommand } from '@aws-sdk/client-s3';
import { SendMessageCommand } from '@aws-sdk/client-sqs';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import request from 'supertest';

// Mocks completos de serviços externos (Prisma, Redis, AWS S3 e SQS)
const mockS3Send = jest.fn<Promise<unknown>, [unknown]>();
const mockSqsSend = jest.fn<Promise<unknown>, [unknown]>();

jest.mock('../config/aws', () => ({
  s3Client: {
    send: (command: unknown): Promise<unknown> => mockS3Send(command),
  },
  sqsClient: {
    send: (command: unknown): Promise<unknown> => mockSqsSend(command),
  },
}));

jest.mock('../config/database', () => ({
  __esModule: true,
  default: {
    user: {
      findMany: jest.fn(),
      findUnique: jest.fn(),
      create: jest.fn(),
    },
    request: {
      findMany: jest.fn(),
      findUnique: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
    },
    requestEvent: {
      create: jest.fn(),
    },
    $queryRaw: jest.fn(),
    $disconnect: jest.fn(),
  },
}));

jest.mock('../config/redis', () => ({
  __esModule: true,
  default: {
    get: jest.fn().mockResolvedValue(null),
    setex: jest.fn().mockResolvedValue('OK'),
    del: jest.fn().mockResolvedValue(1),
    keys: jest.fn().mockResolvedValue([]),
    ping: jest.fn().mockResolvedValue('PONG'),
    on: jest.fn(),
    quit: jest.fn(),
  },
}));

import app from '../app';
import prisma from '../config/database';
import redis from '../config/redis';
import { uploadFile } from '../services/storage.service';
import { ERROR_CODES, PublicUser, RequestDTO, RequestStatus } from '../types';

const mockPrisma = prisma as jest.Mocked<typeof prisma>;
const mockRedis = redis as jest.Mocked<typeof redis>;

const JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret';

const USER_ME: PublicUser = {
  id: 'user-me',
  name: 'Dev Principal',
  email: 'dev@devportal.local',
};

const USER_ANA: PublicUser = {
  id: 'user-ana',
  name: 'Ana Souza',
  email: 'ana@devportal.local',
};

const USER_CARLOS: PublicUser = {
  id: 'user-carlos',
  name: 'Carlos Mendes',
  email: 'carlos@devportal.local',
};

function generateAuthCookie(user: PublicUser = USER_ME): string {
  const token = jwt.sign({ userId: user.id, email: user.email }, JWT_SECRET, {
    expiresIn: '1h',
  });
  return `token=${token}`;
}

function buildRequestDTO(overrides: Partial<RequestDTO> = {}): RequestDTO {
  const now = new Date('2026-12-10T12:00:00.000Z');
  return {
    id: 'req-1',
    title: 'Solicitação de integração',
    description: 'Descrição detalhada para validação de integração.',
    type: 'feature',
    status: 'pending',
    prUrl: null,
    attachmentS3: null,
    authorId: USER_ME.id,
    author: USER_ME,
    assigneeId: null,
    assignee: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function expectErrorShape(body: unknown, expectedCode: string): void {
  expect(body).toEqual(
    expect.objectContaining({
      error: expect.objectContaining({
        message: expect.any(String),
        code: expectedCode,
      }),
    }),
  );
}

describe('Testes de Integração por Endpoint (API Completa)', () => {
  beforeEach((): void => {
    (mockRedis.get as jest.Mock).mockResolvedValue(null);
    (mockRedis.setex as jest.Mock).mockResolvedValue('OK');
    (mockRedis.keys as jest.Mock).mockResolvedValue([]);
    (mockRedis.del as jest.Mock).mockResolvedValue(1);
    (mockRedis.ping as jest.Mock).mockResolvedValue('PONG');
    mockS3Send.mockResolvedValue({});
    mockSqsSend.mockResolvedValue({ MessageId: 'sqs-msg-1' });
  });

  afterEach((): void => {
    jest.clearAllMocks();
  });

  describe('Auth Middleware em todas as rotas protegidas', () => {
    interface ProtectedRoute {
      method: 'get' | 'post' | 'patch';
      path: string;
      body?: Record<string, unknown>;
    }

    const protectedRoutes: ProtectedRoute[] = [
      { method: 'get', path: '/users' },
      { method: 'get', path: '/requests' },
      {
        method: 'post',
        path: '/requests',
        body: {
          title: 'Teste sem auth',
          description: 'Descrição longa o suficiente',
          type: 'bug_fix',
        },
      },
      { method: 'get', path: '/requests/req-1' },
      { method: 'patch', path: '/requests/req-1', body: { status: 'in_progress' } },
      { method: 'patch', path: '/requests/req-1/assign', body: { assigneeId: USER_ANA.id } },
    ];

    it.each(protectedRoutes)(
      'deve retornar 401 UNAUTHORIZED sem cookie em $method $path',
      async ({ method, path, body }): Promise<void> => {
        const req = request(app)[method](path);
        const res = body ? await req.send(body) : await req;

        expect(res.status).toBe(401);
        expectErrorShape(res.body, ERROR_CODES.UNAUTHORIZED);
      },
    );

    it('deve retornar 401 quando token JWT tem payload inválido (sem userId/email)', async (): Promise<void> => {
      const malformedPayloadToken = jwt.sign({ foo: 'bar' }, JWT_SECRET, { expiresIn: '1h' });

      const res = await request(app)
        .get('/users')
        .set('Cookie', `token=${malformedPayloadToken}`);

      expect(res.status).toBe(401);
      expectErrorShape(res.body, ERROR_CODES.UNAUTHORIZED);
    });

    it('deve retornar 401 para token expirado e token com assinatura inválida', async (): Promise<void> => {
      const expiredToken = jwt.sign({ userId: USER_ME.id, email: USER_ME.email }, JWT_SECRET, {
        expiresIn: '0s',
      });
      const wrongSecretToken = jwt.sign(
        { userId: USER_ME.id, email: USER_ME.email },
        'outra-chave-secreta',
        { expiresIn: '1h' },
      );

      const expiredRes = await request(app)
        .get('/requests')
        .set('Cookie', `token=${expiredToken}`);
      const wrongSecretRes = await request(app)
        .get('/requests')
        .set('Cookie', `token=${wrongSecretToken}`);

      expect(expiredRes.status).toBe(401);
      expectErrorShape(expiredRes.body, ERROR_CODES.UNAUTHORIZED);
      expect(wrongSecretRes.status).toBe(401);
      expectErrorShape(wrongSecretRes.body, ERROR_CODES.UNAUTHORIZED);
    });
  });

  describe('GET /health (rota pública)', () => {
    it('deve retornar 200 com { data: { api, database, redis } } sem autenticação', async (): Promise<void> => {
      (mockPrisma.$queryRaw as jest.Mock).mockResolvedValue([{ '?column?': 1 }]);

      const res = await request(app).get('/health');

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        data: { api: 'ok', database: 'ok', redis: 'ok' },
      });
    });

    it('deve retornar 503 quando dependência de infraestrutura falha', async (): Promise<void> => {
      (mockPrisma.$queryRaw as jest.Mock).mockRejectedValue(new Error('DB offline'));

      const res = await request(app).get('/health');

      expect(res.status).toBe(503);
      expect(res.body).toEqual({
        data: { api: 'ok', database: 'error', redis: 'ok' },
      });
    });
  });

  describe('POST /auth/register, POST /auth/login e POST /auth/logout', () => {
    it('POST /auth/register deve retornar 201 com { data } e cookie httpOnly', async (): Promise<void> => {
      (mockPrisma.user.findUnique as jest.Mock).mockResolvedValue(null);
      (mockPrisma.user.create as jest.Mock).mockResolvedValue({
        id: 'new-user-id',
        email: 'novo@devportal.local',
        name: 'Novo Dev',
        passwordHash: 'hashed-password',
        createdAt: new Date(),
      });

      const res = await request(app).post('/auth/register').send({
        email: 'novo@devportal.local',
        name: 'Novo Dev',
        password: 'Password123!',
      });

      expect(res.status).toBe(201);
      expect(res.body).toEqual({
        data: {
          id: 'new-user-id',
          email: 'novo@devportal.local',
          name: 'Novo Dev',
        },
      });
      const setCookie = res.headers['set-cookie'];
      expect(Array.isArray(setCookie) ? setCookie[0] : setCookie).toContain('HttpOnly');
    });

    it('POST /auth/register deve retornar 500 INTERNAL_ERROR em falha inesperada do banco', async (): Promise<void> => {
      (mockPrisma.user.findUnique as jest.Mock).mockRejectedValue(new Error('Falha de conexão'));

      const res = await request(app).post('/auth/register').send({
        email: 'erro@devportal.local',
        name: 'Erro Dev',
        password: 'Password123!',
      });

      expect(res.status).toBe(500);
      expectErrorShape(res.body, ERROR_CODES.INTERNAL_ERROR);
    });

    it('POST /auth/login deve retornar 200 com { data }, 401 para credenciais inválidas e 500 em erro interno', async (): Promise<void> => {
      const passwordHash = await bcrypt.hash('SenhaCorreta123!', 10);
      (mockPrisma.user.findUnique as jest.Mock).mockResolvedValueOnce({
        id: USER_ME.id,
        email: USER_ME.email,
        name: USER_ME.name,
        passwordHash,
        createdAt: new Date(),
      });

      const okRes = await request(app).post('/auth/login').send({
        email: USER_ME.email,
        password: 'SenhaCorreta123!',
      });

      expect(okRes.status).toBe(200);
      expect(okRes.body).toEqual({ data: USER_ME });
      expect(okRes.headers['set-cookie']).toBeDefined();

      (mockPrisma.user.findUnique as jest.Mock).mockResolvedValueOnce(null);
      const unauthRes = await request(app).post('/auth/login').send({
        email: 'desconhecido@devportal.local',
        password: 'SenhaCorreta123!',
      });
      expect(unauthRes.status).toBe(401);
      expectErrorShape(unauthRes.body, ERROR_CODES.INVALID_CREDENTIALS);

      (mockPrisma.user.findUnique as jest.Mock).mockRejectedValueOnce(new Error('DB crash'));
      const errRes = await request(app).post('/auth/login').send({
        email: USER_ME.email,
        password: 'SenhaCorreta123!',
      });
      expect(errRes.status).toBe(500);
      expectErrorShape(errRes.body, ERROR_CODES.INTERNAL_ERROR);
    });

    it('POST /auth/logout deve retornar 200 com { data } e limpar o cookie token', async (): Promise<void> => {
      const res = await request(app).post('/auth/logout');

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        data: { message: 'Logout realizado com sucesso.' },
      });
      const setCookie = res.headers['set-cookie'];
      expect(Array.isArray(setCookie) ? setCookie[0] : setCookie).toContain('token=;');
    });
  });

  describe('GET /users', () => {
    it('deve retornar 200 com { data: PublicUser[] } autenticado', async (): Promise<void> => {
      (mockPrisma.user.findMany as jest.Mock).mockResolvedValue([USER_ANA, USER_CARLOS]);

      const res = await request(app).get('/users').set('Cookie', generateAuthCookie());

      expect(res.status).toBe(200);
      expect(res.body).toEqual({ data: [USER_ANA, USER_CARLOS] });
    });

    it('deve retornar 500 INTERNAL_ERROR em erro do banco', async (): Promise<void> => {
      (mockPrisma.user.findMany as jest.Mock).mockRejectedValue(new Error('DB offline'));

      const res = await request(app).get('/users').set('Cookie', generateAuthCookie());

      expect(res.status).toBe(500);
      expectErrorShape(res.body, ERROR_CODES.INTERNAL_ERROR);
    });
  });

  describe('GET /requests (paginação cursor-based, filtros e cache)', () => {
    it('deve retornar nextCursor quando há mais itens além do limit', async (): Promise<void> => {
      const pageItems = [
        buildRequestDTO({ id: 'req-1', title: 'Item 1' }),
        buildRequestDTO({ id: 'req-2', title: 'Item 2' }),
        buildRequestDTO({ id: 'req-3', title: 'Item 3' }), // item extra indicando próxima página
      ];
      (mockPrisma.request.findMany as jest.Mock).mockResolvedValue(pageItems);

      const res = await request(app)
        .get('/requests?limit=2')
        .set('Cookie', generateAuthCookie());

      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(2);
      expect(res.body.data[0].id).toBe('req-1');
      expect(res.body.data[1].id).toBe('req-2');
      expect(res.body.nextCursor).toBe('req-2');
      expect(mockPrisma.request.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ take: 3 }),
      );
    });

    it('deve retornar nextCursor null na última página usando cursor anterior', async (): Promise<void> => {
      (mockPrisma.request.findMany as jest.Mock).mockResolvedValue([
        buildRequestDTO({ id: 'req-3', title: 'Item 3' }),
      ]);

      const res = await request(app)
        .get('/requests?cursor=req-2&limit=2')
        .set('Cookie', generateAuthCookie());

      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(1);
      expect(res.body.data[0].id).toBe('req-3');
      expect(res.body.nextCursor).toBeNull();
      expect(mockPrisma.request.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          take: 3,
          cursor: { id: 'req-2' },
          skip: 1,
        }),
      );
    });

    it('deve suportar filtros explícitos de author e assignee combinados com cursor', async (): Promise<void> => {
      (mockPrisma.request.findMany as jest.Mock).mockResolvedValue([]);

      const res = await request(app)
        .get(`/requests?author=${USER_ANA.id}&assignee=${USER_CARLOS.id}&limit=10`)
        .set('Cookie', generateAuthCookie());

      expect(res.status).toBe(200);
      expect(res.body).toEqual({ data: [], nextCursor: null });
      expect(mockPrisma.request.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { authorId: USER_ANA.id, assigneeId: USER_CARLOS.id },
          take: 11,
        }),
      );
    });

    it('deve retornar 400 VALIDATION_ERROR para limit inválido (0, 101 ou não numérico)', async (): Promise<void> => {
      const cookie = generateAuthCookie();

      for (const query of ['limit=0', 'limit=101', 'limit=abc']) {
        const res = await request(app).get(`/requests?${query}`).set('Cookie', cookie);
        expect(res.status).toBe(400);
        expectErrorShape(res.body, ERROR_CODES.VALIDATION_ERROR);
      }
    });

    it('deve retornar 500 INTERNAL_ERROR quando Prisma falha na listagem', async (): Promise<void> => {
      (mockPrisma.request.findMany as jest.Mock).mockRejectedValue(new Error('Timeout Prisma'));

      const res = await request(app).get('/requests').set('Cookie', generateAuthCookie());

      expect(res.status).toBe(500);
      expectErrorShape(res.body, ERROR_CODES.INTERNAL_ERROR);
    });
  });

  describe('POST /requests (SQS, anexo S3 e invalidação de cache)', () => {
    it('deve fazer upload no S3 mockado, criar solicitação 201, enviar mensagem SQS e invalidar cache Redis', async (): Promise<void> => {
      const attachmentKey = await uploadFile(
        'attachments/especificacao.pdf',
        Buffer.from('PDF-MOCK'),
        'application/pdf',
      );

      expect(mockS3Send).toHaveBeenCalledTimes(1);
      expect(mockS3Send.mock.calls[0]?.[0]).toBeInstanceOf(PutObjectCommand);

      const created = buildRequestDTO({
        id: 'req-s3-sqs',
        title: 'Implementar anexo S3',
        attachmentS3: attachmentKey,
      });

      (mockPrisma.request.create as jest.Mock).mockResolvedValue(created);
      (mockPrisma.requestEvent.create as jest.Mock).mockResolvedValue({});
      (mockRedis.keys as jest.Mock).mockResolvedValue(['requests:list:author=*:assignee=*:start:20']);

      const res = await request(app)
        .post('/requests')
        .set('Cookie', generateAuthCookie())
        .send({
          title: 'Implementar anexo S3',
          description: 'Descrição detalhada com anexo enviado para S3.',
          type: 'feature',
          attachmentS3: attachmentKey,
        });

      expect(res.status).toBe(201);
      expect(res.body.data.id).toBe('req-s3-sqs');
      expect(res.body.data.attachmentS3).toBe('attachments/especificacao.pdf');

      // Verifica envio real ao sqsClient mockado
      expect(mockSqsSend).toHaveBeenCalledTimes(1);
      const sqsCommand: unknown = mockSqsSend.mock.calls[0]?.[0];
      expect(sqsCommand).toBeInstanceOf(SendMessageCommand);
      if (sqsCommand instanceof SendMessageCommand) {
        const parsedBody: unknown = JSON.parse(sqsCommand.input.MessageBody ?? '{}');
        expect(parsedBody).toEqual({
          requestId: 'req-s3-sqs',
          type: 'feature',
          title: 'Implementar anexo S3',
          authorId: USER_ME.id,
        });
      }

      // Verifica invalidação de cache Redis quando há chaves
      expect(mockRedis.del).toHaveBeenCalledWith('requests:list:author=*:assignee=*:start:20');
    });

    it('deve retornar 201 mesmo quando sqsClient.send falha', async (): Promise<void> => {
      mockSqsSend.mockRejectedValue(new Error('SQS indisponível'));
      (mockPrisma.request.create as jest.Mock).mockResolvedValue(
        buildRequestDTO({ id: 'req-sqs-err' }),
      );
      (mockPrisma.requestEvent.create as jest.Mock).mockResolvedValue({});

      const res = await request(app)
        .post('/requests')
        .set('Cookie', generateAuthCookie())
        .send({
          title: 'Resiliente a SQS',
          description: 'Deve criar mesmo com fila SQS fora do ar.',
          type: 'bug_fix',
        });

      expect(res.status).toBe(201);
      expect(res.body.data.id).toBe('req-sqs-err');
    });

    it('deve retornar 500 INTERNAL_ERROR quando Prisma falha ao criar solicitação', async (): Promise<void> => {
      (mockPrisma.request.create as jest.Mock).mockRejectedValue(new Error('Erro de escrita DB'));

      const res = await request(app)
        .post('/requests')
        .set('Cookie', generateAuthCookie())
        .send({
          title: 'Falha no banco',
          description: 'Simula falha inesperada ao persistir no banco.',
          type: 'migration',
        });

      expect(res.status).toBe(500);
      expectErrorShape(res.body, ERROR_CODES.INTERNAL_ERROR);
    });
  });

  describe('GET /requests/:id', () => {
    it('deve retornar 200 com { data } incluindo events e attachmentS3', async (): Promise<void> => {
      const detailed = {
        ...buildRequestDTO({ id: 'req-detalhe', attachmentS3: 'attachments/doc.pdf' }),
        events: [
          {
            id: 'evt-1',
            requestId: 'req-detalhe',
            eventType: 'status_change',
            payload: { from: null, to: 'pending' },
            createdAt: new Date('2026-12-10T12:00:00.000Z'),
          },
        ],
      };
      (mockPrisma.request.findUnique as jest.Mock).mockResolvedValue(detailed);

      const res = await request(app)
        .get('/requests/req-detalhe')
        .set('Cookie', generateAuthCookie());

      expect(res.status).toBe(200);
      expect(res.body.data.id).toBe('req-detalhe');
      expect(res.body.data.attachmentS3).toBe('attachments/doc.pdf');
      expect(res.body.data.events).toHaveLength(1);
    });

    it('deve retornar 404 NOT_FOUND quando solicitação não existe', async (): Promise<void> => {
      (mockPrisma.request.findUnique as jest.Mock).mockResolvedValue(null);

      const res = await request(app)
        .get('/requests/nao-existe')
        .set('Cookie', generateAuthCookie());

      expect(res.status).toBe(404);
      expectErrorShape(res.body, ERROR_CODES.NOT_FOUND);
    });

    it('deve retornar 500 INTERNAL_ERROR em falha inesperada', async (): Promise<void> => {
      (mockPrisma.request.findUnique as jest.Mock).mockRejectedValue(new Error('Erro DB'));

      const res = await request(app)
        .get('/requests/req-1')
        .set('Cookie', generateAuthCookie());

      expect(res.status).toBe(500);
      expectErrorShape(res.body, ERROR_CODES.INTERNAL_ERROR);
    });
  });

  describe('PATCH /requests/:id (máquina de estados, prUrl e erros)', () => {
    const validTransitions: Array<[RequestStatus, RequestStatus]> = [
      ['pending', 'in_progress'],
      ['pending', 'failed'],
      ['in_progress', 'review'],
      ['in_progress', 'failed'],
      ['review', 'done'],
      ['review', 'failed'],
    ];

    it.each(validTransitions)(
      'deve permitir transição válida %s -> %s com status 200',
      async (from, to): Promise<void> => {
        (mockPrisma.request.findUnique as jest.Mock).mockResolvedValue({
          id: 'req-trans',
          status: from,
        });
        (mockPrisma.request.update as jest.Mock).mockResolvedValue(
          buildRequestDTO({ id: 'req-trans', status: to }),
        );
        (mockPrisma.requestEvent.create as jest.Mock).mockResolvedValue({});

        const res = await request(app)
          .patch('/requests/req-trans')
          .set('Cookie', generateAuthCookie())
          .send({ status: to });

        expect(res.status).toBe(200);
        expect(res.body.data.status).toBe(to);
      },
    );

    const invalidTransitions: Array<[RequestStatus, RequestStatus]> = [
      ['pending', 'done'],
      ['pending', 'review'],
      ['in_progress', 'pending'],
      ['in_progress', 'done'],
      ['review', 'pending'],
      ['done', 'in_progress'],
      ['failed', 'pending'],
    ];

    it.each(invalidTransitions)(
      'deve rejeitar transição inválida %s -> %s com 400 INVALID_TRANSITION',
      async (from, to): Promise<void> => {
        (mockPrisma.request.findUnique as jest.Mock).mockResolvedValue({
          id: 'req-trans-inv',
          status: from,
        });

        const res = await request(app)
          .patch('/requests/req-trans-inv')
          .set('Cookie', generateAuthCookie())
          .send({ status: to });

        expect(res.status).toBe(400);
        expectErrorShape(res.body, ERROR_CODES.INVALID_TRANSITION);
      },
    );

    it('deve retornar 404 NOT_FOUND e 500 INTERNAL_ERROR nos cenários de erro', async (): Promise<void> => {
      (mockPrisma.request.findUnique as jest.Mock).mockResolvedValueOnce(null);
      const notFoundRes = await request(app)
        .patch('/requests/inexistente')
        .set('Cookie', generateAuthCookie())
        .send({ status: 'in_progress' });

      expect(notFoundRes.status).toBe(404);
      expectErrorShape(notFoundRes.body, ERROR_CODES.NOT_FOUND);

      (mockPrisma.request.findUnique as jest.Mock).mockRejectedValueOnce(new Error('DB erro'));
      const errRes = await request(app)
        .patch('/requests/req-1')
        .set('Cookie', generateAuthCookie())
        .send({ status: 'in_progress' });

      expect(errRes.status).toBe(500);
      expectErrorShape(errRes.body, ERROR_CODES.INTERNAL_ERROR);
    });
  });

  describe('PATCH /requests/:id/assign', () => {
    it('deve retornar 200 ao delegar e 200 ao remover delegação com { data }', async (): Promise<void> => {
      (mockPrisma.request.findUnique as jest.Mock).mockResolvedValueOnce(buildRequestDTO());
      (mockPrisma.user.findUnique as jest.Mock)
        .mockResolvedValueOnce(USER_ANA)
        .mockResolvedValueOnce(USER_ME);
      (mockPrisma.request.update as jest.Mock).mockResolvedValueOnce(
        buildRequestDTO({ assigneeId: USER_ANA.id, assignee: USER_ANA }),
      );
      (mockPrisma.requestEvent.create as jest.Mock).mockResolvedValue({});

      const assignRes = await request(app)
        .patch('/requests/req-1/assign')
        .set('Cookie', generateAuthCookie())
        .send({ assigneeId: USER_ANA.id });

      expect(assignRes.status).toBe(200);
      expect(assignRes.body.data.assignee).toEqual(USER_ANA);

      (mockPrisma.request.findUnique as jest.Mock).mockResolvedValueOnce(
        buildRequestDTO({ assigneeId: USER_ANA.id, assignee: USER_ANA }),
      );
      (mockPrisma.user.findUnique as jest.Mock).mockResolvedValueOnce(USER_ME);
      (mockPrisma.request.update as jest.Mock).mockResolvedValueOnce(buildRequestDTO());

      const unassignRes = await request(app)
        .patch('/requests/req-1/assign')
        .set('Cookie', generateAuthCookie())
        .send({ assigneeId: null });

      expect(unassignRes.status).toBe(200);
      expect(unassignRes.body.data.assignee).toBeNull();
    });

    it('deve retornar 403 FORBIDDEN, 404 NOT_FOUND e 500 INTERNAL_ERROR nos cenários de erro', async (): Promise<void> => {
      (mockPrisma.request.findUnique as jest.Mock).mockResolvedValueOnce(
        buildRequestDTO({
          authorId: USER_ANA.id,
          author: USER_ANA,
          assigneeId: USER_CARLOS.id,
          assignee: USER_CARLOS,
        }),
      );
      const forbiddenRes = await request(app)
        .patch('/requests/req-1/assign')
        .set('Cookie', generateAuthCookie(USER_ME))
        .send({ assigneeId: USER_ME.id });

      expect(forbiddenRes.status).toBe(403);
      expectErrorShape(forbiddenRes.body, ERROR_CODES.FORBIDDEN);

      (mockPrisma.request.findUnique as jest.Mock).mockResolvedValueOnce(null);
      const notFoundRes = await request(app)
        .patch('/requests/inexistente/assign')
        .set('Cookie', generateAuthCookie(USER_ME))
        .send({ assigneeId: USER_ANA.id });

      expect(notFoundRes.status).toBe(404);
      expectErrorShape(notFoundRes.body, ERROR_CODES.NOT_FOUND);

      (mockPrisma.request.findUnique as jest.Mock).mockRejectedValueOnce(new Error('DB crash'));
      const errRes = await request(app)
        .patch('/requests/req-1/assign')
        .set('Cookie', generateAuthCookie(USER_ME))
        .send({ assigneeId: USER_ANA.id });

      expect(errRes.status).toBe(500);
      expectErrorShape(errRes.body, ERROR_CODES.INTERNAL_ERROR);
    });
  });

  describe('Rotas inexistentes (notFoundMiddleware)', () => {
    it('deve retornar 404 com formato { error: { message, code: "NOT_FOUND" } }', async (): Promise<void> => {
      const res = await request(app).get('/rota-que-nao-existe');

      expect(res.status).toBe(404);
      expectErrorShape(res.body, ERROR_CODES.NOT_FOUND);
    });
  });
});
