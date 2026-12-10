import { GetObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { s3Client } from '../config/aws';
import { env } from '../config/env';
import { createAppError } from '../middleware/error.middleware';
import { ERROR_CODES } from '../types';

function isAsyncIterable(value: unknown): value is AsyncIterable<unknown> {
  return (
    typeof value === 'object' &&
    value !== null &&
    Symbol.asyncIterator in value &&
    typeof (value as Record<symbol, unknown>)[Symbol.asyncIterator] === 'function'
  );
}

function chunkToBuffer(chunk: unknown): Buffer {
  if (Buffer.isBuffer(chunk)) {
    return chunk;
  }
  if (chunk instanceof Uint8Array) {
    return Buffer.from(chunk);
  }
  if (typeof chunk === 'string') {
    return Buffer.from(chunk);
  }
  throw createAppError('Formato de chunk inválido no stream S3.', 500, ERROR_CODES.INTERNAL_ERROR);
}

export async function uploadFile(
  key: string,
  body: Buffer,
  contentType: string,
): Promise<string> {
  const command = new PutObjectCommand({
    Bucket: env.S3_BUCKET,
    Key: key,
    Body: body,
    ContentType: contentType,
  });

  try {
    await s3Client.send(command);
    console.info(`Arquivo enviado para S3: ${key}`);
    return key;
  } catch (err: unknown) {
    console.error(`Erro ao enviar arquivo para S3 (${key}):`, err);
    throw err;
  }
}

export async function downloadFile(key: string): Promise<Buffer> {
  const command = new GetObjectCommand({
    Bucket: env.S3_BUCKET,
    Key: key,
  });

  try {
    const result = await s3Client.send(command);

    if (!isAsyncIterable(result.Body)) {
      throw createAppError(
        `Conteúdo indisponível para o arquivo S3: ${key}`,
        500,
        ERROR_CODES.INTERNAL_ERROR,
      );
    }

    const chunks: Buffer[] = [];
    for await (const chunk of result.Body) {
      chunks.push(chunkToBuffer(chunk));
    }

    return Buffer.concat(chunks);
  } catch (err: unknown) {
    console.error(`Erro ao baixar arquivo do S3 (${key}):`, err);
    throw err;
  }
}
