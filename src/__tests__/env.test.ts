import { parseEnv } from '../config/env';

describe('Validação de variáveis de ambiente (parseEnv)', () => {
  const baseEnv: NodeJS.ProcessEnv = {
    DATABASE_URL: 'postgresql://devportal:devportal@localhost:5432/devportal_test',
    JWT_SECRET: 'test-jwt-secret',
  };

  it('deve aplicar valores padrão para variáveis opcionais', () => {
    const parsed = parseEnv(baseEnv);

    expect(parsed.NODE_ENV).toBe('development');
    expect(parsed.PORT).toBe(3001);
    expect(parsed.REDIS_URL).toBe('redis://localhost:6379');
    expect(parsed.AWS_ENDPOINT).toBe('http://localhost:4566');
    expect(parsed.AWS_REGION).toBe('us-east-1');
    expect(parsed.AWS_ACCESS_KEY_ID).toBe('test');
    expect(parsed.AWS_SECRET_ACCESS_KEY).toBe('test');
    expect(parsed.S3_BUCKET).toBe('devportal-attachments');
    expect(parsed.SQS_QUEUE_URL).toBe('http://localhost:4566/000000000000/devportal-requests');
    expect(parsed.SENTRY_DSN).toBeUndefined();
    expect(parsed.DELEGATION_WEBHOOK_URL).toBeUndefined();
    expect(parsed.DELEGATION_WEBHOOK_TOKEN).toBeUndefined();
    expect(parsed.APP_URL).toBeUndefined();
  });

  it('deve converter strings vazias de variáveis opcionais para undefined', () => {
    const parsed = parseEnv({
      ...baseEnv,
      SENTRY_DSN: '',
      DELEGATION_WEBHOOK_URL: '   ',
      DELEGATION_WEBHOOK_TOKEN: '',
      APP_URL: '',
    });

    expect(parsed.SENTRY_DSN).toBeUndefined();
    expect(parsed.DELEGATION_WEBHOOK_URL).toBeUndefined();
    expect(parsed.DELEGATION_WEBHOOK_TOKEN).toBeUndefined();
    expect(parsed.APP_URL).toBeUndefined();
  });

  it('deve aceitar variáveis opcionais válidas e converter PORT para número', () => {
    const parsed = parseEnv({
      ...baseEnv,
      NODE_ENV: 'production',
      PORT: '4000',
      JWT_SECRET: 'segredo-super-seguro-de-producao',
      SENTRY_DSN: 'https://key@sentry.io/123',
      DELEGATION_WEBHOOK_URL: 'https://hooks.example.com/delegation',
      DELEGATION_WEBHOOK_TOKEN: 'secret-token',
      APP_URL: 'https://devportal.example.com',
    });

    expect(parsed.NODE_ENV).toBe('production');
    expect(parsed.PORT).toBe(4000);
    expect(parsed.SENTRY_DSN).toBe('https://key@sentry.io/123');
    expect(parsed.DELEGATION_WEBHOOK_URL).toBe('https://hooks.example.com/delegation');
    expect(parsed.DELEGATION_WEBHOOK_TOKEN).toBe('secret-token');
    expect(parsed.APP_URL).toBe('https://devportal.example.com');
  });

  it('deve lançar erro quando DATABASE_URL ou JWT_SECRET estão ausentes', () => {
    expect(() => parseEnv({})).toThrow(/DATABASE_URL/);
    expect(() => parseEnv({})).toThrow(/JWT_SECRET/);
  });

  it('deve lançar erro quando PORT é inválida', () => {
    expect(() => parseEnv({ ...baseEnv, PORT: '99999' })).toThrow(/PORT/);
    expect(() => parseEnv({ ...baseEnv, PORT: 'abc' })).toThrow(/PORT/);
  });

  it('deve lançar erro quando NODE_ENV é inválido', () => {
    expect(() => parseEnv({ ...baseEnv, NODE_ENV: 'staging' })).toThrow(/NODE_ENV/);
  });

  it('deve lançar erro em produção quando JWT_SECRET tem menos de 16 caracteres', () => {
    expect(() =>
      parseEnv({
        ...baseEnv,
        NODE_ENV: 'production',
        JWT_SECRET: 'curta',
      }),
    ).toThrow(/JWT_SECRET/);
  });

  it('deve lançar erro quando uma URL opcional é inválida', () => {
    expect(() =>
      parseEnv({
        ...baseEnv,
        DELEGATION_WEBHOOK_URL: 'nao-e-url',
      }),
    ).toThrow(/DELEGATION_WEBHOOK_URL/);
  });
});
