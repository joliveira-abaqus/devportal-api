import { DeleteMessageCommand, Message, ReceiveMessageCommand } from '@aws-sdk/client-sqs';

// Mock do Prisma
const mockPrismaRequestUpdate = jest.fn<Promise<unknown>, [unknown]>();
const mockPrismaRequestEventCreate = jest.fn<Promise<unknown>, [unknown]>();
jest.mock('../config/database', () => ({
  __esModule: true,
  default: {
    request: {
      update: (args: unknown): Promise<unknown> => mockPrismaRequestUpdate(args),
    },
    requestEvent: {
      create: (args: unknown): Promise<unknown> => mockPrismaRequestEventCreate(args),
    },
    $disconnect: jest.fn<Promise<void>, []>(),
  },
}));

// Mock dos clientes AWS (SQS e S3)
const mockSqsSend = jest.fn<Promise<unknown>, [unknown]>();
const mockS3Send = jest.fn<Promise<unknown>, [unknown]>();
jest.mock('../config/aws', () => ({
  sqsClient: {
    send: (command: unknown): Promise<unknown> => mockSqsSend(command),
  },
  s3Client: {
    send: (command: unknown): Promise<unknown> => mockS3Send(command),
  },
}));

import { AppError } from '../middleware/error.middleware';
import { ERROR_CODES, QueueMessage } from '../types';
import {
  parseQueueMessage,
  pollMessages,
  processMessage,
  startWorker,
  withRetry,
} from '../workers/request-processor';

const FAST_OPTIONS = {
  processingDelayMs: 0,
  maxRetries: 3,
  retryBaseDelayMs: 0,
};

function createValidBody(overrides: Partial<QueueMessage> = {}): string {
  const payload: QueueMessage = {
    requestId: 'req-123',
    type: 'bug_fix',
    title: 'Fix bug',
    authorId: 'user-123',
    ...overrides,
  };
  return JSON.stringify(payload);
}

describe('Request Processor Worker', () => {
  afterEach((): void => {
    jest.clearAllMocks();
  });

  describe('parseQueueMessage (validação e tipagem)', () => {
    it('deve validar e retornar payload tipado como QueueMessage', (): void => {
      const payload: QueueMessage = parseQueueMessage(createValidBody());

      expect(payload).toEqual({
        requestId: 'req-123',
        type: 'bug_fix',
        title: 'Fix bug',
        authorId: 'user-123',
      });
    });

    it('deve lançar AppError 400 VALIDATION_ERROR quando JSON é malformado', (): void => {
      let caught: unknown;
      try {
        parseQueueMessage('json-invalido{{{');
      } catch (err: unknown) {
        caught = err;
      }

      expect(caught).toBeInstanceOf(AppError);
      if (caught instanceof AppError) {
        expect(caught.statusCode).toBe(400);
        expect(caught.code).toBe(ERROR_CODES.VALIDATION_ERROR);
        expect(caught.message).toContain('Payload JSON inválido na mensagem SQS');
      }
    });

    it('deve lançar AppError 400 VALIDATION_ERROR quando faltam campos obrigatórios', (): void => {
      let caught: unknown;
      try {
        parseQueueMessage(JSON.stringify({ requestId: 'req-1' }));
      } catch (err: unknown) {
        caught = err;
      }

      expect(caught).toBeInstanceOf(AppError);
      if (caught instanceof AppError) {
        expect(caught.statusCode).toBe(400);
        expect(caught.code).toBe(ERROR_CODES.VALIDATION_ERROR);
        expect(caught.message).toContain('Payload inválido na mensagem SQS');
      }
    });

    it('deve rejeitar campos vazios ou com tipos inválidos', (): void => {
      expect(() =>
        parseQueueMessage(
          JSON.stringify({
            requestId: '',
            type: 123,
            title: null,
            authorId: '',
          }),
        ),
      ).toThrow('Payload inválido na mensagem SQS');
    });
  });

  describe('withRetry (retries e backoff)', () => {
    it('deve tentar novamente e ter sucesso após falhas transitórias', async (): Promise<void> => {
      const op = jest
        .fn<Promise<string>, []>()
        .mockRejectedValueOnce(new Error('erro transitório 1'))
        .mockRejectedValueOnce(new Error('erro transitório 2'))
        .mockResolvedValue('ok');

      const result = await withRetry(op, { maxAttempts: 3, baseDelayMs: 0 });

      expect(result).toBe('ok');
      expect(op).toHaveBeenCalledTimes(3);
    });

    it('deve aguardar backoff exponencial quando baseDelayMs > 0', async (): Promise<void> => {
      const op = jest
        .fn<Promise<string>, []>()
        .mockRejectedValueOnce(new Error('timeout 1'))
        .mockResolvedValue('recuperado');

      const startedAt = Date.now();
      const result = await withRetry(op, { maxAttempts: 2, baseDelayMs: 10 });
      const elapsedMs = Date.now() - startedAt;

      expect(result).toBe('recuperado');
      expect(op).toHaveBeenCalledTimes(2);
      expect(elapsedMs).toBeGreaterThanOrEqual(5);
    });

    it('deve relançar erro quando esgota tentativas', async (): Promise<void> => {
      const op = jest.fn<Promise<string>, []>().mockRejectedValue(new Error('falha persistente'));

      await expect(withRetry(op, { maxAttempts: 2, baseDelayMs: 0 })).rejects.toThrow(
        'falha persistente',
      );
      expect(op).toHaveBeenCalledTimes(2);
    });

    it('deve normalizar maxAttempts < 1 para 1 tentativa', async (): Promise<void> => {
      const op = jest.fn<Promise<string>, []>().mockRejectedValue(new Error('erro único'));

      await expect(withRetry(op, { maxAttempts: 0, baseDelayMs: 0 })).rejects.toThrow('erro único');
      expect(op).toHaveBeenCalledTimes(1);
    });

    it('não deve tentar novamente quando shouldRetry retorna false', async (): Promise<void> => {
      const op = jest.fn<Promise<string>, []>().mockRejectedValue(new Error('erro fatal'));

      await expect(
        withRetry(op, { maxAttempts: 3, baseDelayMs: 0, shouldRetry: (): boolean => false }),
      ).rejects.toThrow('erro fatal');
      expect(op).toHaveBeenCalledTimes(1);
    });

    it('deve suportar shouldRetry seletivo baseado no tipo do erro', async (): Promise<void> => {
      const op = jest
        .fn<Promise<string>, []>()
        .mockRejectedValueOnce(new Error('TRANSIENT'))
        .mockRejectedValueOnce(new Error('FATAL'));

      await expect(
        withRetry(op, {
          maxAttempts: 5,
          baseDelayMs: 0,
          shouldRetry: (err: unknown): boolean => err instanceof Error && err.message === 'TRANSIENT',
        }),
      ).rejects.toThrow('FATAL');
      expect(op).toHaveBeenCalledTimes(2);
    });
  });

  describe('processMessage', () => {
    it('deve processar mensagem válida: atualiza status para in_progress e review e cria eventos', async (): Promise<void> => {
      mockPrismaRequestUpdate.mockResolvedValue({});
      mockPrismaRequestEventCreate.mockResolvedValue({});

      const message: Message = {
        MessageId: 'msg-1',
        Body: createValidBody(),
        ReceiptHandle: 'receipt-1',
      };

      await processMessage(message, { processingDelayMs: 5, maxRetries: 2, retryBaseDelayMs: 0 });

      expect(mockPrismaRequestUpdate).toHaveBeenCalledTimes(2);
      expect(mockPrismaRequestUpdate).toHaveBeenNthCalledWith(1, {
        where: { id: 'req-123' },
        data: { status: 'in_progress' },
      });
      expect(mockPrismaRequestUpdate).toHaveBeenNthCalledWith(2, {
        where: { id: 'req-123' },
        data: { status: 'review' },
      });

      expect(mockPrismaRequestEventCreate).toHaveBeenCalledTimes(2);
      expect(mockPrismaRequestEventCreate).toHaveBeenNthCalledWith(1, {
        data: {
          requestId: 'req-123',
          eventType: 'status_change',
          payload: { from: 'pending', to: 'in_progress' },
        },
      });
      expect(mockPrismaRequestEventCreate).toHaveBeenNthCalledWith(2, {
        data: {
          requestId: 'req-123',
          eventType: 'status_change',
          payload: { from: 'in_progress', to: 'review' },
        },
      });
    });

    it('deve ignorar mensagem sem Body sem erro e sem tocar no banco', async (): Promise<void> => {
      const message: Message = {
        MessageId: 'msg-2',
        ReceiptHandle: 'receipt-2',
      };

      await expect(processMessage(message, FAST_OPTIONS)).resolves.toBeUndefined();
      expect(mockPrismaRequestUpdate).not.toHaveBeenCalled();
      expect(mockPrismaRequestEventCreate).not.toHaveBeenCalled();
    });

    it('deve lançar erro quando o Body contém JSON inválido sem tocar no banco', async (): Promise<void> => {
      const message: Message = {
        MessageId: 'msg-3',
        Body: 'json-invalido{{{',
        ReceiptHandle: 'receipt-3',
      };

      await expect(processMessage(message, FAST_OPTIONS)).rejects.toThrow(
        'Payload JSON inválido na mensagem SQS',
      );
      expect(mockPrismaRequestUpdate).not.toHaveBeenCalled();
      expect(mockPrismaRequestEventCreate).not.toHaveBeenCalled();
    });

    it('deve lançar erro de validação quando Body não obedece ao schema QueueMessage', async (): Promise<void> => {
      const message: Message = {
        MessageId: 'msg-schema',
        Body: JSON.stringify({ requestId: 'req-1' }),
        ReceiptHandle: 'receipt-schema',
      };

      await expect(processMessage(message, FAST_OPTIONS)).rejects.toThrow(
        'Payload inválido na mensagem SQS',
      );
      expect(mockPrismaRequestUpdate).not.toHaveBeenCalled();
    });

    it('deve recuperar de erro transitório na primeira transição usando retry', async (): Promise<void> => {
      mockPrismaRequestUpdate
        .mockRejectedValueOnce(new Error('DB timeout'))
        .mockResolvedValue({});
      mockPrismaRequestEventCreate.mockResolvedValue({});

      const message: Message = {
        MessageId: 'msg-retry-1',
        Body: createValidBody({ requestId: 'req-retry-1', type: 'feature' }),
        ReceiptHandle: 'receipt-retry-1',
      };

      await processMessage(message, FAST_OPTIONS);

      expect(mockPrismaRequestUpdate).toHaveBeenCalledTimes(3);
      expect(mockPrismaRequestEventCreate).toHaveBeenCalledTimes(2);
    });

    it('deve recuperar de erro transitório na segunda transição (in_progress -> review)', async (): Promise<void> => {
      mockPrismaRequestUpdate
        .mockResolvedValueOnce({}) // pending -> in_progress OK
        .mockRejectedValueOnce(new Error('Deadlock temporário')) // in_progress -> review falha 1x
        .mockResolvedValueOnce({}); // in_progress -> review OK na 2ª tentativa
      mockPrismaRequestEventCreate.mockResolvedValue({});

      const message: Message = {
        MessageId: 'msg-retry-2',
        Body: createValidBody({ requestId: 'req-retry-2' }),
        ReceiptHandle: 'receipt-retry-2',
      };

      await processMessage(message, FAST_OPTIONS);

      expect(mockPrismaRequestUpdate).toHaveBeenCalledTimes(3);
      expect(mockPrismaRequestEventCreate).toHaveBeenCalledTimes(2);
    });

    it('deve marcar solicitação como failed (from: pending) quando retries se esgotam na 1ª transição', async (): Promise<void> => {
      mockPrismaRequestUpdate
        .mockRejectedValueOnce(new Error('DB indisponível'))
        .mockRejectedValueOnce(new Error('DB indisponível'))
        .mockResolvedValueOnce({}); // markRequestAsFailed
      mockPrismaRequestEventCreate.mockResolvedValue({});

      const message: Message = {
        MessageId: 'msg-exhaust-1',
        Body: createValidBody({ requestId: 'req-fail-1' }),
        ReceiptHandle: 'receipt-fail-1',
      };

      await expect(
        processMessage(message, { processingDelayMs: 0, maxRetries: 2, retryBaseDelayMs: 0 }),
      ).rejects.toThrow('DB indisponível');

      expect(mockPrismaRequestUpdate).toHaveBeenLastCalledWith({
        where: { id: 'req-fail-1' },
        data: { status: 'failed' },
      });
      expect(mockPrismaRequestEventCreate).toHaveBeenCalledWith({
        data: {
          requestId: 'req-fail-1',
          eventType: 'status_change',
          payload: { from: 'pending', to: 'failed', reason: 'DB indisponível' },
        },
      });
    });

    it('deve marcar solicitação como failed (from: in_progress) quando retries se esgotam na 2ª transição', async (): Promise<void> => {
      mockPrismaRequestUpdate
        .mockResolvedValueOnce({}) // pending -> in_progress OK
        .mockRejectedValueOnce(new Error('Erro ao mover para review'))
        .mockRejectedValueOnce(new Error('Erro ao mover para review'))
        .mockResolvedValueOnce({}); // markRequestAsFailed
      mockPrismaRequestEventCreate.mockResolvedValue({});

      const message: Message = {
        MessageId: 'msg-exhaust-2',
        Body: createValidBody({ requestId: 'req-fail-2' }),
        ReceiptHandle: 'receipt-fail-2',
      };

      await expect(
        processMessage(message, { processingDelayMs: 0, maxRetries: 2, retryBaseDelayMs: 0 }),
      ).rejects.toThrow('Erro ao mover para review');

      expect(mockPrismaRequestUpdate).toHaveBeenLastCalledWith({
        where: { id: 'req-fail-2' },
        data: { status: 'failed' },
      });
      expect(mockPrismaRequestEventCreate).toHaveBeenLastCalledWith({
        data: {
          requestId: 'req-fail-2',
          eventType: 'status_change',
          payload: { from: 'in_progress', to: 'failed', reason: 'Erro ao mover para review' },
        },
      });
    });

    it('deve logar erro e preservar exceção original quando markRequestAsFailed também falha', async (): Promise<void> => {
      const consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation((): void => undefined);
      mockPrismaRequestUpdate
        .mockRejectedValueOnce(new Error('Erro principal'))
        .mockRejectedValueOnce(new Error('Falha ao marcar failed'));

      const message: Message = {
        MessageId: 'msg-double-fail',
        Body: createValidBody({ requestId: 'req-double-fail' }),
        ReceiptHandle: 'receipt-double-fail',
      };

      await expect(
        processMessage(message, { processingDelayMs: 0, maxRetries: 1, retryBaseDelayMs: 0 }),
      ).rejects.toThrow('Erro principal');

      expect(consoleErrorSpy).toHaveBeenCalledWith(
        'Falha ao marcar solicitação req-double-fail como failed:',
        expect.any(Error),
      );
      consoleErrorSpy.mockRestore();
    });

    it('deve usar motivo "erro desconhecido" quando erro lançado não é instância de Error', async (): Promise<void> => {
      mockPrismaRequestUpdate
        .mockRejectedValueOnce('falha-string')
        .mockResolvedValueOnce({});
      mockPrismaRequestEventCreate.mockResolvedValue({});

      const message: Message = {
        MessageId: 'msg-non-error',
        Body: createValidBody({ requestId: 'req-non-error' }),
        ReceiptHandle: 'receipt-non-error',
      };

      await expect(
        processMessage(message, { processingDelayMs: 0, maxRetries: 1, retryBaseDelayMs: 0 }),
      ).rejects.toBe('falha-string');

      expect(mockPrismaRequestEventCreate).toHaveBeenCalledWith({
        data: {
          requestId: 'req-non-error',
          eventType: 'status_change',
          payload: { from: 'pending', to: 'failed', reason: 'erro desconhecido' },
        },
      });
    });
  });

  describe('pollMessages', () => {
    it('deve processar e deletar cada mensagem quando SQS retorna mensagens', async (): Promise<void> => {
      mockPrismaRequestUpdate.mockResolvedValue({});
      mockPrismaRequestEventCreate.mockResolvedValue({});

      const messages: Message[] = [
        {
          MessageId: 'msg-a',
          Body: createValidBody({ requestId: 'req-a', type: 'feature', title: 'Feature A' }),
          ReceiptHandle: 'receipt-a',
        },
        {
          MessageId: 'msg-b',
          Body: createValidBody({ requestId: 'req-b', type: 'bug_fix', title: 'Bug B' }),
          ReceiptHandle: 'receipt-b',
        },
      ];

      mockSqsSend.mockResolvedValueOnce({ Messages: messages }).mockResolvedValue({});

      await pollMessages(FAST_OPTIONS);

      expect(mockSqsSend).toHaveBeenCalledTimes(3);
      expect(mockSqsSend.mock.calls[0]?.[0]).toBeInstanceOf(ReceiveMessageCommand);
      expect(mockSqsSend.mock.calls[1]?.[0]).toBeInstanceOf(DeleteMessageCommand);
      expect(mockSqsSend.mock.calls[2]?.[0]).toBeInstanceOf(DeleteMessageCommand);
    });

    it('não deve processar nada quando SQS retorna lista vazia', async (): Promise<void> => {
      mockSqsSend.mockResolvedValue({ Messages: [] });

      await pollMessages(FAST_OPTIONS);

      expect(mockSqsSend).toHaveBeenCalledTimes(1);
      expect(mockPrismaRequestUpdate).not.toHaveBeenCalled();
    });

    it('não deve processar nada quando SQS retorna sem campo Messages', async (): Promise<void> => {
      mockSqsSend.mockResolvedValue({});

      await pollMessages(FAST_OPTIONS);

      expect(mockSqsSend).toHaveBeenCalledTimes(1);
      expect(mockPrismaRequestUpdate).not.toHaveBeenCalled();
    });

    it('não deve quebrar quando SQS lança erro ao receber mensagens', async (): Promise<void> => {
      mockSqsSend.mockRejectedValue(new Error('SQS unavailable'));

      await expect(pollMessages(FAST_OPTIONS)).resolves.toBeUndefined();
    });

    it('não deve tentar deletar mensagem sem ReceiptHandle', async (): Promise<void> => {
      mockPrismaRequestUpdate.mockResolvedValue({});
      mockPrismaRequestEventCreate.mockResolvedValue({});

      const messages: Message[] = [
        {
          MessageId: 'msg-no-receipt',
          Body: createValidBody({ requestId: 'req-nr' }),
        },
      ];

      mockSqsSend.mockResolvedValueOnce({ Messages: messages });

      await pollMessages(FAST_OPTIONS);

      expect(mockSqsSend).toHaveBeenCalledTimes(1);
    });

    it('não deve deletar mensagem que falha e deve continuar processando as demais do lote', async (): Promise<void> => {
      mockPrismaRequestUpdate.mockResolvedValue({});
      mockPrismaRequestEventCreate.mockResolvedValue({});

      const messages: Message[] = [
        {
          Body: 'json-invalido',
          ReceiptHandle: 'receipt-fail',
        },
        {
          MessageId: 'msg-ok',
          Body: createValidBody({ requestId: 'req-ok', type: 'feature' }),
          ReceiptHandle: 'receipt-ok',
        },
      ];

      mockSqsSend.mockResolvedValueOnce({ Messages: messages }).mockResolvedValue({});

      await pollMessages(FAST_OPTIONS);

      // ReceiveMessageCommand + apenas 1 DeleteMessageCommand (para receipt-ok)
      expect(mockSqsSend).toHaveBeenCalledTimes(2);
      const deleteCmd: unknown = mockSqsSend.mock.calls[1]?.[0];
      expect(deleteCmd).toBeInstanceOf(DeleteMessageCommand);
      if (deleteCmd instanceof DeleteMessageCommand) {
        expect(deleteCmd.input.ReceiptHandle).toBe('receipt-ok');
      }
      expect(mockPrismaRequestUpdate).toHaveBeenCalledWith({
        where: { id: 'req-ok' },
        data: { status: 'review' },
      });
    });

    it('deve capturar erro ao deletar mensagem no SQS sem interromper o lote', async (): Promise<void> => {
      mockPrismaRequestUpdate.mockResolvedValue({});
      mockPrismaRequestEventCreate.mockResolvedValue({});

      const messages: Message[] = [
        {
          MessageId: 'msg-del-fail',
          Body: createValidBody({ requestId: 'req-1' }),
          ReceiptHandle: 'receipt-1',
        },
        {
          MessageId: 'msg-del-ok',
          Body: createValidBody({ requestId: 'req-2' }),
          ReceiptHandle: 'receipt-2',
        },
      ];

      mockSqsSend
        .mockResolvedValueOnce({ Messages: messages })
        .mockRejectedValueOnce(new Error('Falha ao deletar receipt-1'))
        .mockResolvedValueOnce({});

      await expect(pollMessages(FAST_OPTIONS)).resolves.toBeUndefined();
      expect(mockSqsSend).toHaveBeenCalledTimes(3);
    });
  });

  describe('startWorker', () => {
    it('deve encerrar o loop graciosamente quando AbortSignal é acionado', async (): Promise<void> => {
      const controller = new AbortController();
      mockSqsSend.mockImplementation(async (): Promise<{ Messages: Message[] }> => {
        controller.abort();
        return { Messages: [] };
      });

      await startWorker({
        pollIntervalMs: 0,
        signal: controller.signal,
        processOptions: FAST_OPTIONS,
      });

      expect(mockSqsSend).toHaveBeenCalledTimes(1);
    });

    it('deve executar múltiplos ciclos respeitando pollIntervalMs até AbortSignal', async (): Promise<void> => {
      const controller = new AbortController();
      let calls = 0;
      mockSqsSend.mockImplementation(async (): Promise<{ Messages: Message[] }> => {
        calls += 1;
        if (calls >= 2) {
          controller.abort();
        }
        return { Messages: [] };
      });

      await startWorker({
        pollIntervalMs: 5,
        signal: controller.signal,
        processOptions: FAST_OPTIONS,
      });

      expect(calls).toBe(2);
    });

    it('não deve fazer polling se AbortSignal já estiver abortado', async (): Promise<void> => {
      const controller = new AbortController();
      controller.abort();

      await startWorker({
        pollIntervalMs: 5,
        signal: controller.signal,
        processOptions: FAST_OPTIONS,
      });

      expect(mockSqsSend).not.toHaveBeenCalled();
    });
  });
});
