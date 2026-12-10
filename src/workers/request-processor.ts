import { Message } from '@aws-sdk/client-sqs';
import { env } from '../config/env';
import { badRequest } from '../middleware/error.middleware';
import { createRequestEvent } from '../repositories/request-event.repository';
import { updateRequestStatus } from '../repositories/request.repository';
import { deleteMessage, receiveMessages } from '../services/queue.service';
import { ERROR_CODES, QueueMessage, RequestStatus, queueMessageSchema } from '../types';

const DEFAULT_POLL_INTERVAL_MS = 5000;
const DEFAULT_PROCESSING_DELAY_MS = 2000;
const DEFAULT_MAX_RETRIES = 3;
const DEFAULT_RETRY_BASE_DELAY_MS = 200;

export interface RetryOptions {
  maxAttempts?: number;
  baseDelayMs?: number;
  shouldRetry?: (error: unknown) => boolean;
}

export interface ProcessMessageOptions {
  processingDelayMs?: number;
  maxRetries?: number;
  retryBaseDelayMs?: number;
}

export interface WorkerOptions {
  pollIntervalMs?: number;
  processOptions?: ProcessMessageOptions;
  signal?: AbortSignal;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function parseQueueMessage(rawBody: string): QueueMessage {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawBody);
  } catch (err: unknown) {
    const reason = err instanceof Error ? err.message : 'erro desconhecido';
    throw badRequest(`Payload JSON inválido na mensagem SQS: ${reason}`, ERROR_CODES.VALIDATION_ERROR);
  }

  const result = queueMessageSchema.safeParse(parsed);
  if (!result.success) {
    const details = result.error.issues
      .map((issue) => `${issue.path.map(String).join('.')}: ${issue.message}`)
      .join('; ');
    throw badRequest(
      `Payload inválido na mensagem SQS: ${details}`,
      ERROR_CODES.VALIDATION_ERROR,
    );
  }

  return result.data;
}

export async function withRetry<T>(
  operation: () => Promise<T>,
  options: RetryOptions = {},
): Promise<T> {
  const maxAttempts = Math.max(1, options.maxAttempts ?? DEFAULT_MAX_RETRIES);
  const baseDelayMs = Math.max(0, options.baseDelayMs ?? DEFAULT_RETRY_BASE_DELAY_MS);
  const shouldRetry = options.shouldRetry ?? ((): boolean => true);

  let attempt = 0;
  for (;;) {
    attempt += 1;
    try {
      return await operation();
    } catch (err: unknown) {
      if (attempt >= maxAttempts || !shouldRetry(err)) {
        throw err;
      }
      const delayMs = baseDelayMs * 2 ** (attempt - 1);
      console.warn(
        `Tentativa ${attempt}/${maxAttempts} falhou no worker; aguardando ${delayMs}ms para nova tentativa:`,
        err,
      );
      if (delayMs > 0) {
        await sleep(delayMs);
      }
    }
  }
}

async function transitionStatus(
  requestId: string,
  from: RequestStatus,
  to: RequestStatus,
): Promise<void> {
  await updateRequestStatus(requestId, to);
  await createRequestEvent({
    requestId,
    eventType: 'status_change',
    payload: { from, to },
  });
}

async function markRequestAsFailed(
  requestId: string,
  from: RequestStatus,
  reason: string,
): Promise<void> {
  try {
    await updateRequestStatus(requestId, 'failed');
    await createRequestEvent({
      requestId,
      eventType: 'status_change',
      payload: { from, to: 'failed', reason },
    });
  } catch (err: unknown) {
    console.error(`Falha ao marcar solicitação ${requestId} como failed:`, err);
  }
}

export async function processMessage(
  message: Message,
  options: ProcessMessageOptions = {},
): Promise<void> {
  if (!message.Body) {
    console.warn('Mensagem SQS sem body, ignorando.');
    return;
  }

  const payload = parseQueueMessage(message.Body);
  console.info(`Processando solicitação: ${payload.requestId} (${payload.type})`);

  const processingDelayMs = options.processingDelayMs ?? DEFAULT_PROCESSING_DELAY_MS;
  const retryOptions: RetryOptions = {
    maxAttempts: options.maxRetries ?? DEFAULT_MAX_RETRIES,
    baseDelayMs: options.retryBaseDelayMs ?? DEFAULT_RETRY_BASE_DELAY_MS,
  };

  let currentStatus: RequestStatus = 'pending';

  try {
    await withRetry(
      () => transitionStatus(payload.requestId, 'pending', 'in_progress'),
      retryOptions,
    );
    currentStatus = 'in_progress';

    // Simula processamento (em produção, aqui seria a integração com Devin ou outro serviço)
    if (processingDelayMs > 0) {
      await sleep(processingDelayMs);
    }

    await withRetry(
      () => transitionStatus(payload.requestId, 'in_progress', 'review'),
      retryOptions,
    );

    console.info(`Solicitação ${payload.requestId} processada com sucesso.`);
  } catch (err: unknown) {
    const reason = err instanceof Error ? err.message : 'erro desconhecido';
    console.error(`Falha definitiva ao processar solicitação ${payload.requestId}: ${reason}`, err);
    await markRequestAsFailed(payload.requestId, currentStatus, reason);
    throw err;
  }
}

export async function pollMessages(options: ProcessMessageOptions = {}): Promise<void> {
  let messages: Message[];
  try {
    messages = await receiveMessages();
  } catch (err: unknown) {
    console.error('Erro ao buscar mensagens do SQS:', err);
    return;
  }

  for (const message of messages) {
    try {
      await processMessage(message, options);

      if (message.ReceiptHandle) {
        await deleteMessage(message.ReceiptHandle);
      }
    } catch (err: unknown) {
      console.error(`Erro ao processar mensagem ${message.MessageId ?? 'sem-id'}:`, err);
    }
  }
}

export async function startWorker(options: WorkerOptions = {}): Promise<void> {
  const pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
  console.info('Worker de processamento de solicitações iniciado.');
  console.info(`Polling da fila: ${env.SQS_QUEUE_URL}`);

  while (!options.signal?.aborted) {
    await pollMessages(options.processOptions);
    if (!options.signal?.aborted && pollIntervalMs > 0) {
      await sleep(pollIntervalMs);
    }
  }

  console.info('Worker de processamento de solicitações encerrado.');
}

// Inicia o worker apenas quando executado diretamente
if (require.main === module) {
  const controller = new AbortController();
  const handleShutdown = (): void => {
    console.info('Sinal de encerramento recebido pelo worker.');
    controller.abort();
  };

  process.on('SIGINT', handleShutdown);
  process.on('SIGTERM', handleShutdown);

  startWorker({ signal: controller.signal }).catch((err: unknown) => {
    console.error('Erro fatal no worker:', err);
    process.exit(1);
  });
}
