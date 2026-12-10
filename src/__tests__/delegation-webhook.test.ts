import request from 'supertest';
import jwt from 'jsonwebtoken';
import app from '../app';
import prisma from '../config/database';
import { sendDelegationWebhook } from '../services/delegation-webhook.service';

jest.mock('../config/database', () => ({
  __esModule: true,
  default: {
    user: { findMany: jest.fn(), findUnique: jest.fn() },
    request: { findMany: jest.fn(), findUnique: jest.fn(), create: jest.fn(), update: jest.fn() },
    requestEvent: { create: jest.fn() },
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

jest.mock('../services/queue.service', () => ({
  sendToQueue: jest.fn().mockResolvedValue('mock-message-id'),
}));

const mockPrisma = prisma as jest.Mocked<typeof prisma>;

const WEBHOOK_URL = 'https://hooks.example.test/delegation';
const ME = { id: 'test-user-id', name: 'Test User', email: 'test@devportal.local' };
const ANA = { id: 'user-ana', name: 'Ana Souza', email: 'ana.souza@devportal.local' };
const USERS: Record<string, typeof ME> = { [ME.id]: ME, [ANA.id]: ANA };

function authCookie(userId = ME.id): string {
  const secret = process.env.JWT_SECRET || 'devportal-jwt-secret-change-in-production';
  return `token=${jwt.sign({ userId, email: 'test@devportal.local' }, secret, { expiresIn: '1h' })}`;
}

function buildRequest(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'req-1',
    title: 'Solicitação',
    description: 'Descrição da solicitação',
    type: 'feature',
    status: 'pending',
    authorId: ME.id,
    author: ME,
    assigneeId: null,
    assignee: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

const flush = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

describe('Webhook de delegação', () => {
  const originalFetch = global.fetch;
  let fetchMock: jest.Mock;

  beforeEach(() => {
    fetchMock = jest.fn().mockResolvedValue({ ok: true, status: 200 });
    global.fetch = fetchMock as unknown as typeof fetch;
    process.env.DELEGATION_WEBHOOK_URL = WEBHOOK_URL;
    process.env.DELEGATION_WEBHOOK_TOKEN = 'token-de-teste';
    process.env.APP_URL = 'https://devportal.example.test/';
    (mockPrisma.user.findUnique as jest.Mock).mockImplementation(
      ({ where }: { where: { id: string } }) => Promise.resolve(USERS[where.id] ?? null),
    );
    (mockPrisma.requestEvent.create as jest.Mock).mockResolvedValue({});
  });

  afterEach(() => {
    global.fetch = originalFetch;
    delete process.env.DELEGATION_WEBHOOK_URL;
    delete process.env.DELEGATION_WEBHOOK_TOKEN;
    delete process.env.APP_URL;
    jest.clearAllMocks();
  });

  describe('sendDelegationWebhook', () => {
    it('deve enviar o payload com Bearer token e link da solicitação', async () => {
      await sendDelegationWebhook({
        id: 'req-9',
        title: 'Corrigir login',
        author: ME,
        assignee: ANA,
      });

      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url, init] = fetchMock.mock.calls[0];
      expect(url).toBe(WEBHOOK_URL);
      expect(init.method).toBe('POST');
      expect(init.headers).toEqual({
        'Content-Type': 'application/json',
        Authorization: 'Bearer token-de-teste',
      });
      expect(init.signal).toBeInstanceOf(AbortSignal);
      expect(JSON.parse(init.body)).toEqual({
        action: 'delegated',
        requestId: 'req-9',
        requestTitle: 'Corrigir login',
        assigneeEmail: ANA.email,
        assigneeName: ANA.name,
        authorName: ME.name,
        appUrl: 'https://devportal.example.test/requests/req-9',
      });
    });

    it('não deve fazer nada quando DELEGATION_WEBHOOK_URL não está definida', async () => {
      delete process.env.DELEGATION_WEBHOOK_URL;

      await sendDelegationWebhook({
        id: 'req-9',
        title: 'Corrigir login',
        author: ME,
        assignee: ANA,
      });

      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('não deve fazer nada sem responsável', async () => {
      await sendDelegationWebhook({
        id: 'req-9',
        title: 'Corrigir login',
        author: ME,
        assignee: null,
      });

      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('não deve lançar quando o webhook falha ou responde erro', async () => {
      const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
      fetchMock
        .mockRejectedValueOnce(new Error('timeout'))
        .mockResolvedValueOnce({ ok: false, status: 500 });

      const input = { id: 'req-9', title: 'Corrigir login', author: ME, assignee: ANA };
      await expect(sendDelegationWebhook(input)).resolves.toBeUndefined();
      await expect(sendDelegationWebhook(input)).resolves.toBeUndefined();

      expect(errorSpy).toHaveBeenCalledTimes(2);
      expect(errorSpy.mock.calls.flat().join(' ')).not.toContain('token-de-teste');
      errorSpy.mockRestore();
    });
  });

  describe('rotas', () => {
    it('POST /requests com assigneeId deve disparar o webhook', async () => {
      (mockPrisma.request.create as jest.Mock).mockResolvedValue(
        buildRequest({ id: 'req-new', title: 'Nova delegada', assigneeId: ANA.id, assignee: ANA }),
      );

      const res = await request(app)
        .post('/requests')
        .set('Cookie', authCookie())
        .send({
          title: 'Nova delegada',
          description: 'Descrição com responsável',
          type: 'feature',
          assigneeId: ANA.id,
        });
      await flush();

      expect(res.status).toBe(201);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({
        requestId: 'req-new',
        assigneeEmail: ANA.email,
      });
    });

    it('POST /requests sem assigneeId não deve disparar o webhook', async () => {
      (mockPrisma.request.create as jest.Mock).mockResolvedValue(buildRequest({ id: 'req-x' }));

      const res = await request(app)
        .post('/requests')
        .set('Cookie', authCookie())
        .send({
          title: 'Sem responsável',
          description: 'Descrição sem delegação',
          type: 'bug_fix',
        });
      await flush();

      expect(res.status).toBe(201);
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('POST /requests deve responder 201 mesmo se o webhook falhar', async () => {
      jest.spyOn(console, 'error').mockImplementation(() => undefined);
      fetchMock.mockRejectedValue(new Error('rede indisponível'));
      (mockPrisma.request.create as jest.Mock).mockResolvedValue(
        buildRequest({ id: 'req-new', assigneeId: ANA.id, assignee: ANA }),
      );

      const res = await request(app)
        .post('/requests')
        .set('Cookie', authCookie())
        .send({
          title: 'Nova delegada',
          description: 'Descrição com responsável',
          type: 'feature',
          assigneeId: ANA.id,
        });
      await flush();

      expect(res.status).toBe(201);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('PATCH /requests/:id/assign para novo responsável deve disparar o webhook', async () => {
      (mockPrisma.request.findUnique as jest.Mock).mockResolvedValue(buildRequest());
      (mockPrisma.request.update as jest.Mock).mockResolvedValue(
        buildRequest({ assigneeId: ANA.id, assignee: ANA }),
      );

      const res = await request(app)
        .patch('/requests/req-1/assign')
        .set('Cookie', authCookie())
        .send({ assigneeId: ANA.id });
      await flush();

      expect(res.status).toBe(200);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({
        action: 'delegated',
        requestId: 'req-1',
        assigneeEmail: ANA.email,
        authorName: ME.name,
      });
    });

    it('PATCH /requests/:id/assign com null não deve disparar o webhook', async () => {
      (mockPrisma.request.findUnique as jest.Mock).mockResolvedValue(
        buildRequest({ assigneeId: ANA.id, assignee: ANA }),
      );
      (mockPrisma.request.update as jest.Mock).mockResolvedValue(buildRequest());

      const res = await request(app)
        .patch('/requests/req-1/assign')
        .set('Cookie', authCookie())
        .send({ assigneeId: null });
      await flush();

      expect(res.status).toBe(200);
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('PATCH /requests/:id/assign para o mesmo responsável não deve disparar o webhook', async () => {
      (mockPrisma.request.findUnique as jest.Mock).mockResolvedValue(
        buildRequest({ assigneeId: ANA.id, assignee: ANA }),
      );
      (mockPrisma.request.update as jest.Mock).mockResolvedValue(
        buildRequest({ assigneeId: ANA.id, assignee: ANA }),
      );

      const res = await request(app)
        .patch('/requests/req-1/assign')
        .set('Cookie', authCookie())
        .send({ assigneeId: ANA.id });
      await flush();

      expect(res.status).toBe(200);
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('não deve disparar quando DELEGATION_WEBHOOK_URL não está definida', async () => {
      delete process.env.DELEGATION_WEBHOOK_URL;
      (mockPrisma.request.findUnique as jest.Mock).mockResolvedValue(buildRequest());
      (mockPrisma.request.update as jest.Mock).mockResolvedValue(
        buildRequest({ assigneeId: ANA.id, assignee: ANA }),
      );

      const res = await request(app)
        .patch('/requests/req-1/assign')
        .set('Cookie', authCookie())
        .send({ assigneeId: ANA.id });
      await flush();

      expect(res.status).toBe(200);
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });
});
