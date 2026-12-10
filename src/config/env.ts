import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config();

function emptyToUndefined(value: unknown): unknown {
  if (typeof value === 'string' && value.trim() === '') {
    return undefined;
  }
  return value;
}

const optionalNonEmptyString = z.preprocess(emptyToUndefined, z.string().min(1).optional());
const optionalUrl = z.preprocess(
  emptyToUndefined,
  z.string().url('Deve ser uma URL válida.').optional(),
);

export const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce
      .number()
      .int('PORT deve ser um número inteiro.')
      .min(1, 'PORT deve ser entre 1 e 65535.')
      .max(65535, 'PORT deve ser entre 1 e 65535.')
      .default(3001),
    DATABASE_URL: z.string().min(1, 'DATABASE_URL é obrigatória.'),
    REDIS_URL: z.string().min(1, 'REDIS_URL é obrigatória.').default('redis://localhost:6379'),
    JWT_SECRET: z.string().min(1, 'JWT_SECRET é obrigatória.'),
    AWS_ENDPOINT: z
      .string()
      .url('AWS_ENDPOINT deve ser uma URL válida.')
      .default('http://localhost:4566'),
    AWS_REGION: z.string().min(1).default('us-east-1'),
    AWS_ACCESS_KEY_ID: z.string().min(1).default('test'),
    AWS_SECRET_ACCESS_KEY: z.string().min(1).default('test'),
    S3_BUCKET: z.string().min(1).default('devportal-attachments'),
    SQS_QUEUE_URL: z
      .string()
      .url('SQS_QUEUE_URL deve ser uma URL válida.')
      .default('http://localhost:4566/000000000000/devportal-requests'),
    SENTRY_DSN: optionalUrl,
    DELEGATION_WEBHOOK_URL: optionalUrl,
    DELEGATION_WEBHOOK_TOKEN: optionalNonEmptyString,
    APP_URL: optionalUrl,
  })
  .superRefine((data, ctx) => {
    if (data.NODE_ENV === 'production' && data.JWT_SECRET.length < 16) {
      ctx.addIssue({
        code: 'custom',
        path: ['JWT_SECRET'],
        message: 'JWT_SECRET deve ter no mínimo 16 caracteres em produção.',
      });
    }
  });

export type EnvConfig = z.infer<typeof envSchema>;

export function parseEnv(rawEnv: NodeJS.ProcessEnv = process.env): EnvConfig {
  const result = envSchema.safeParse(rawEnv);

  if (!result.success) {
    const formatted = result.error.issues
      .map((issue) => `${issue.path.map(String).join('.')}: ${issue.message}`)
      .join('; ');
    throw new Error(`Configuração de ambiente inválida: ${formatted}`);
  }

  return result.data;
}

export const env: EnvConfig = parseEnv(process.env);
