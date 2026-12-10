import request from 'supertest';
import jwt from 'jsonwebtoken';
import app from '../app';
import prisma from '../config/database';
import redis from '../config/redis';

// Mock do Prisma
jest.mock('../config/database', () => ({
  __esModule: true,
  default: {
    user: {
      findMany: jest.fn(),
      findUnique: jest.fn(),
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

// Mock do Redis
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

// Mock do SQS
jest.mock('../services/queue.service', () => ({
  sendToQueue: jest.fn().mockResolvedValue('mock-message-id'),
}));

const mockPrisma = prisma as jest.Mocked<typeof prisma>;
const mockRedis = redis as jest.Mocked<typeof redis>;

const JWT_SECRET = process.env.JWT_SECRET || 'devportal-jwt-secret-change-in-production';

const ME = { id: 'test-user-id', name: 'Test User', email: 'test@devportal.local' };
const ANA = { id: 'user-ana', name: 'Ana Souza', email: 'ana.souza@devportal.local' };
const CARLOS = { id: 'user-carlos', name: 'Carlos Mendes', email: 'carlos.mendes@devportal.local' };

const USERS: Record<string, typeof ME> = { [ME.id]: ME, [ANA.id]: ANA, [CARLOS.id]: CARLOS };

function generateAuthCookie(userId = ME.id): string {
  const token = jwt.sign({ userId, email: 'test@devportal.local' }, JWT_SECRET, {
    expiresIn: '1h',
  });
  return `token=${token}`;
}

function mockUserLookup(): void {
  (mockPrisma.user.findUnique as jest.Mock).mockImplementation(
    ({ where }: { where: { id: string } }) => Promise.resolve(USERS[where.id] ?? null),
  );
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

describe('Delegação de solicitações', () => {
  beforeEach(() => {
    mockUserLookup();
    (mockRedis.get as jest.Mock).mockResolvedValue(null);
    (mockPrisma.requestEvent.create as jest.Mock).mockResolvedValue({});
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('GET /requests com filtros', () => {
    it('deve filtrar por assignee=me usando o usuário autenticado', async () => {
      (mockPrisma.request.findMany as jest.Mock).mockResolvedValue([]);

      const res = await request(app)
        .get('/requests?assignee=me')
        .set('Cookie', generateAuthCookie());

      expect(res.status).toBe(200);
      expect(mockPrisma.request.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { assigneeId: ME.id } }),
      );
    });

    it('deve filtrar por author=me usando o usuário autenticado', async () => {
      (mockPrisma.request.findMany as jest.Mock).mockResolvedValue([]);

      const res = await request(app)
        .get('/requests?author=me')
        .set('Cookie', generateAuthCookie());

      expect(res.status).toBe(200);
      expect(mockPrisma.request.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { authorId: ME.id } }),
      );
    });

    it('deve incluir assignee na listagem e usar chave de cache por filtro', async () => {
      (mockPrisma.request.findMany as jest.Mock).mockResolvedValue([
        buildRequest({ assigneeId: ME.id, assignee: ME, authorId: ANA.id, author: ANA }),
      ]);

      const res = await request(app)
        .get('/requests?assignee=me')
        .set('Cookie', generateAuthCookie());

      expect(res.status).toBe(200);
      expect(res.body.data[0].assignee).toEqual(ME);
      expect(mockPrisma.request.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          include: expect.objectContaining({
            assignee: { select: { id: true, name: true, email: true } },
          }),
        }),
      );
      expect(mockRedis.setex).toHaveBeenCalledWith(
        expect.stringContaining(`assignee=${ME.id}`),
        expect.any(Number),
        expect.any(String),
      );
    });
  });

  describe('POST /requests com assigneeId', () => {
    it('deve criar já delegada e registrar evento assigned', async () => {
      (mockPrisma.request.create as jest.Mock).mockResolvedValue(
        buildRequest({ id: 'req-new', assigneeId: ANA.id, assignee: ANA }),
      );

      const res = await request(app)
        .post('/requests')
        .set('Cookie', generateAuthCookie())
        .send({
          title: 'Nova delegada',
          description: 'Descrição com responsável definido',
          type: 'feature',
          assigneeId: ANA.id,
        });

      expect(res.status).toBe(201);
      expect(res.body.data.assignee).toEqual(ANA);
      expect(mockPrisma.request.create).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ assigneeId: ANA.id }) }),
      );
      expect(mockPrisma.requestEvent.create).toHaveBeenCalledWith({
        data: {
          requestId: 'req-new',
          eventType: 'assigned',
          payload: {
            from: null,
            to: { id: ANA.id, name: ANA.name },
            by: { id: ME.id, name: ME.name },
          },
        },
      });
    });

    it('deve retornar 400 quando o assignee não existe', async () => {
      const res = await request(app)
        .post('/requests')
        .set('Cookie', generateAuthCookie())
        .send({
          title: 'Nova delegada',
          description: 'Descrição com responsável inexistente',
          type: 'feature',
          assigneeId: 'user-fantasma',
        });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('INVALID_ASSIGNEE');
      expect(mockPrisma.request.create).not.toHaveBeenCalled();
    });

    it('não deve registrar evento assigned quando não há assigneeId', async () => {
      (mockPrisma.request.create as jest.Mock).mockResolvedValue(buildRequest({ id: 'req-x' }));

      const res = await request(app)
        .post('/requests')
        .set('Cookie', generateAuthCookie())
        .send({ title: 'Sem responsável', description: 'Descrição sem delegação', type: 'bug_fix' });

      expect(res.status).toBe(201);
      expect(mockPrisma.requestEvent.create).toHaveBeenCalledTimes(1);
      expect(mockPrisma.requestEvent.create).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ eventType: 'status_change' }) }),
      );
    });
  });

  describe('PATCH /requests/:id/assign', () => {
    it('deve retornar 401 sem autenticação', async () => {
      const res = await request(app).patch('/requests/req-1/assign').send({ assigneeId: ANA.id });
      expect(res.status).toBe(401);
    });

    it('deve delegar a solicitação e registrar evento assigned', async () => {
      (mockPrisma.request.findUnique as jest.Mock).mockResolvedValue(buildRequest());
      (mockPrisma.request.update as jest.Mock).mockResolvedValue(
        buildRequest({ assigneeId: ANA.id, assignee: ANA }),
      );

      const res = await request(app)
        .patch('/requests/req-1/assign')
        .set('Cookie', generateAuthCookie())
        .send({ assigneeId: ANA.id });

      expect(res.status).toBe(200);
      expect(res.body.data.assignee).toEqual(ANA);
      expect(mockPrisma.request.update).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: 'req-1' }, data: { assigneeId: ANA.id } }),
      );
      expect(mockPrisma.requestEvent.create).toHaveBeenCalledWith({
        data: {
          requestId: 'req-1',
          eventType: 'assigned',
          payload: {
            from: null,
            to: { id: ANA.id, name: ANA.name },
            by: { id: ME.id, name: ME.name },
          },
        },
      });
      expect(mockRedis.keys).toHaveBeenCalled();
    });

    it('deve permitir que o responsável atual redelegue', async () => {
      (mockPrisma.request.findUnique as jest.Mock).mockResolvedValue(
        buildRequest({ authorId: CARLOS.id, author: CARLOS, assigneeId: ANA.id, assignee: ANA }),
      );
      (mockPrisma.request.update as jest.Mock).mockResolvedValue(
        buildRequest({ authorId: CARLOS.id, author: CARLOS, assigneeId: ME.id, assignee: ME }),
      );

      const res = await request(app)
        .patch('/requests/req-1/assign')
        .set('Cookie', generateAuthCookie(ANA.id))
        .send({ assigneeId: ME.id });

      expect(res.status).toBe(200);
      expect(mockPrisma.requestEvent.create).toHaveBeenCalledWith({
        data: {
          requestId: 'req-1',
          eventType: 'assigned',
          payload: {
            from: { id: ANA.id, name: ANA.name },
            to: { id: ME.id, name: ME.name },
            by: { id: ANA.id, name: ANA.name },
          },
        },
      });
    });

    it('deve permitir remover a delegação com assigneeId null', async () => {
      (mockPrisma.request.findUnique as jest.Mock).mockResolvedValue(
        buildRequest({ assigneeId: ANA.id, assignee: ANA }),
      );
      (mockPrisma.request.update as jest.Mock).mockResolvedValue(buildRequest());

      const res = await request(app)
        .patch('/requests/req-1/assign')
        .set('Cookie', generateAuthCookie())
        .send({ assigneeId: null });

      expect(res.status).toBe(200);
      expect(mockPrisma.request.update).toHaveBeenCalledWith(
        expect.objectContaining({ data: { assigneeId: null } }),
      );
      expect(mockPrisma.requestEvent.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            eventType: 'assigned',
            payload: expect.objectContaining({ from: { id: ANA.id, name: ANA.name }, to: null }),
          }),
        }),
      );
    });

    it('não deve registrar evento quando o responsável não muda', async () => {
      (mockPrisma.request.findUnique as jest.Mock).mockResolvedValue(
        buildRequest({ assigneeId: ANA.id, assignee: ANA }),
      );
      (mockPrisma.request.update as jest.Mock).mockResolvedValue(
        buildRequest({ assigneeId: ANA.id, assignee: ANA }),
      );

      const res = await request(app)
        .patch('/requests/req-1/assign')
        .set('Cookie', generateAuthCookie())
        .send({ assigneeId: ANA.id });

      expect(res.status).toBe(200);
      expect(mockPrisma.requestEvent.create).not.toHaveBeenCalled();
    });

    it('deve retornar 403 quando o usuário não é autor nem responsável', async () => {
      (mockPrisma.request.findUnique as jest.Mock).mockResolvedValue(
        buildRequest({ authorId: ANA.id, author: ANA, assigneeId: CARLOS.id, assignee: CARLOS }),
      );

      const res = await request(app)
        .patch('/requests/req-1/assign')
        .set('Cookie', generateAuthCookie())
        .send({ assigneeId: ME.id });

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('FORBIDDEN');
      expect(mockPrisma.request.update).not.toHaveBeenCalled();
    });

    it('deve retornar 404 quando a solicitação não existe', async () => {
      (mockPrisma.request.findUnique as jest.Mock).mockResolvedValue(null);

      const res = await request(app)
        .patch('/requests/inexistente/assign')
        .set('Cookie', generateAuthCookie())
        .send({ assigneeId: ANA.id });

      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('NOT_FOUND');
    });

    it('deve retornar 400 quando o assignee não existe', async () => {
      (mockPrisma.request.findUnique as jest.Mock).mockResolvedValue(buildRequest());

      const res = await request(app)
        .patch('/requests/req-1/assign')
        .set('Cookie', generateAuthCookie())
        .send({ assigneeId: 'user-fantasma' });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('INVALID_ASSIGNEE');
      expect(mockPrisma.request.update).not.toHaveBeenCalled();
    });

    it('deve retornar 400 (Zod) quando assigneeId não é enviado', async () => {
      const res = await request(app)
        .patch('/requests/req-1/assign')
        .set('Cookie', generateAuthCookie())
        .send({});

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    });
  });
});
