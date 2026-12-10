import request from 'supertest';
import jwt from 'jsonwebtoken';
import app from '../app';
import prisma from '../config/database';

// Mock do Prisma
jest.mock('../config/database', () => ({
  __esModule: true,
  default: {
    user: {
      findMany: jest.fn(),
      findUnique: jest.fn(),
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

const mockPrisma = prisma as jest.Mocked<typeof prisma>;

const JWT_SECRET = process.env.JWT_SECRET || 'devportal-jwt-secret-change-in-production';

function generateAuthCookie(): string {
  const token = jwt.sign({ userId: 'test-user-id', email: 'test@devportal.local' }, JWT_SECRET, {
    expiresIn: '1h',
  });
  return `token=${token}`;
}

describe('Users Routes', () => {
  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('GET /users', () => {
    it('deve retornar 401 sem autenticação', async () => {
      const res = await request(app).get('/users');
      expect(res.status).toBe(401);
      expect(mockPrisma.user.findMany).not.toHaveBeenCalled();
    });

    it('deve listar usuários da org apenas com id, name e email', async () => {
      const users = [
        { id: 'u-1', name: 'Ana Souza', email: 'ana.souza@devportal.local' },
        { id: 'u-2', name: 'Carlos Mendes', email: 'carlos.mendes@devportal.local' },
      ];
      (mockPrisma.user.findMany as jest.Mock).mockResolvedValue(users);

      const res = await request(app).get('/users').set('Cookie', generateAuthCookie());

      expect(res.status).toBe(200);
      expect(res.body.data).toEqual(users);
      expect(mockPrisma.user.findMany).toHaveBeenCalledWith({
        select: { id: true, name: true, email: true },
        orderBy: { name: 'asc' },
      });
    });

    it('deve repassar erros do banco para o error handler', async () => {
      (mockPrisma.user.findMany as jest.Mock).mockRejectedValue(new Error('DB fora do ar'));

      const res = await request(app).get('/users').set('Cookie', generateAuthCookie());

      expect(res.status).toBe(500);
      expect(res.body.error.code).toBe('INTERNAL_ERROR');
    });
  });
});
