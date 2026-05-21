import request from 'supertest';
import app from '../app';
import prisma from '../config/database';
import redis from '../config/redis';

// Mock do Prisma
jest.mock('../config/database', () => ({
  __esModule: true,
  default: {
    user: {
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
    $runCommandRaw: jest.fn(),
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
const mockRedis = redis as jest.Mocked<typeof redis>;

describe('Health Check', () => {
  afterEach(() => {
    jest.clearAllMocks();
  });

  it('deve retornar 200 com todos os checks "ok" quando tudo está funcionando', async () => {
    (mockPrisma.$runCommandRaw as jest.Mock).mockResolvedValue({ ok: 1 });
    (mockRedis.ping as jest.Mock).mockResolvedValue('PONG');

    const res = await request(app).get('/health');

    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({
      api: 'ok',
      database: 'ok',
      redis: 'ok',
    });
  });

  it('deve retornar 503 com database "error" quando o banco falha', async () => {
    (mockPrisma.$runCommandRaw as jest.Mock).mockRejectedValue(new Error('Connection refused'));
    (mockRedis.ping as jest.Mock).mockResolvedValue('PONG');

    const res = await request(app).get('/health');

    expect(res.status).toBe(503);
    expect(res.body.data.database).toBe('error');
    expect(res.body.data.redis).toBe('ok');
    expect(res.body.data.api).toBe('ok');
  });

  it('deve retornar 503 com redis "error" quando o Redis falha', async () => {
    (mockPrisma.$runCommandRaw as jest.Mock).mockResolvedValue({ ok: 1 });
    (mockRedis.ping as jest.Mock).mockRejectedValue(new Error('Redis connection refused'));

    const res = await request(app).get('/health');

    expect(res.status).toBe(503);
    expect(res.body.data.redis).toBe('error');
    expect(res.body.data.database).toBe('ok');
    expect(res.body.data.api).toBe('ok');
  });

  it('deve retornar 503 quando ambos banco e Redis falham', async () => {
    (mockPrisma.$runCommandRaw as jest.Mock).mockRejectedValue(new Error('DB down'));
    (mockRedis.ping as jest.Mock).mockRejectedValue(new Error('Redis down'));

    const res = await request(app).get('/health');

    expect(res.status).toBe(503);
    expect(res.body.data.database).toBe('error');
    expect(res.body.data.redis).toBe('error');
    expect(res.body.data.api).toBe('ok');
  });
});
