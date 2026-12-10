import { Message } from '@aws-sdk/client-sqs';

// Mock do Prisma
const mockPrismaRequestUpdate = jest.fn();
const mockPrismaRequestEventCreate = jest.fn();
jest.mock('../config/database', () => ({
  __esModule: true,
  default: {
    request: {
      update: (...args: unknown[]) => mockPrismaRequestUpdate(...args),
    },
    requestEvent: {
      create: (...args: unknown[]) => mockPrismaRequestEventCreate(...args),
    },
    $disconnect: jest.fn(),
  },
}));

// Mock do SQS client
const mockSqsSend = jest.fn();
jest.mock('../config/aws', () => ({
  sqsClient: {
    send: (...args: unknown[]) => mockSqsSend(...args),
  },
  s3Client: {},
}));

import {
  parseQueueMessage,
  pollMessages,
  processMessage,
  startWorker,
  withRetry,
} from '../workers/request-processor';

describe('Request Processor Worker', () => {
  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('processMessage', () => {
    it('deve processar mensagem válida: atualiza status e cria eventos', async () => {
      mockPrismaRequestUpdate.mockResolvedValue({});
      mockPrismaRequestEventCreate.mockResolvedValue({});

      const message: Message = {
        MessageId: 'msg-1',
        Body: JSON.stringify({
          requestId: 'req-123',
          type: 'bug_fix',
          title: 'Fix bug',
          authorId: 'user-123',
        }),
        ReceiptHandle: 'receipt-1',
      };

      await processMessage(message);

      // Deve atualizar status para in_progress e depois review
      expect(mockPrismaRequestUpdate).toHaveBeenCalledTimes(2);
      expect(mockPrismaRequestUpdate).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'req-123' },
          data: { status: 'in_progress' },
        }),
      );
      expect(mockPrismaRequestUpdate).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'req-123' },
          data: { status: 'review' },
        }),
      );

      // Deve criar 2 requestEvent (status_change para in_progress e review)
      expect(mockPrismaRequestEventCreate).toHaveBeenCalledTimes(2);
      expect(mockPrismaRequestEventCreate).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            requestId: 'req-123',
            eventType: 'status_change',
            payload: { from: 'pending', to: 'in_progress' },
          }),
        }),
      );
      expect(mockPrismaRequestEventCreate).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            requestId: 'req-123',
            eventType: 'status_change',
            payload: { from: 'in_progress', to: 'review' },
          }),
        }),
      );
    }, 10000);

    it('deve ignorar mensagem sem Body sem erro', async () => {
      const message: Message = {
        MessageId: 'msg-2',
        ReceiptHandle: 'receipt-2',
      };

      await expect(processMessage(message)).resolves.toBeUndefined();
      expect(mockPrismaRequestUpdate).not.toHaveBeenCalled();
      expect(mockPrismaRequestEventCreate).not.toHaveBeenCalled();
    });

    it('deve lançar erro quando o Body contém JSON inválido', async () => {
      const message: Message = {
        MessageId: 'msg-3',
        Body: 'json-invalido{{{',
        ReceiptHandle: 'receipt-3',
      };

      await expect(processMessage(message)).rejects.toThrow();
    });
  });

  describe('pollMessages', () => {
    it('deve processar e deletar cada mensagem quando SQS retorna mensagens', async () => {
      mockPrismaRequestUpdate.mockResolvedValue({});
      mockPrismaRequestEventCreate.mockResolvedValue({});

      const messages: Message[] = [
        {
          MessageId: 'msg-a',
          Body: JSON.stringify({
            requestId: 'req-a',
            type: 'feature',
            title: 'Feature A',
            authorId: 'user-a',
          }),
          ReceiptHandle: 'receipt-a',
        },
        {
          MessageId: 'msg-b',
          Body: JSON.stringify({
            requestId: 'req-b',
            type: 'bug_fix',
            title: 'Bug B',
            authorId: 'user-b',
          }),
          ReceiptHandle: 'receipt-b',
        },
      ];

      // Primeira chamada retorna mensagens (ReceiveMessageCommand), demais chamadas para DeleteMessageCommand
      mockSqsSend
        .mockResolvedValueOnce({ Messages: messages })
        .mockResolvedValue({});

      await pollMessages();

      // ReceiveMessageCommand + 2 DeleteMessageCommand
      expect(mockSqsSend).toHaveBeenCalledTimes(3);
    }, 15000);

    it('não deve processar nada quando SQS retorna vazio', async () => {
      mockSqsSend.mockResolvedValue({ Messages: [] });

      await pollMessages();

      expect(mockSqsSend).toHaveBeenCalledTimes(1);
      expect(mockPrismaRequestUpdate).not.toHaveBeenCalled();
    });

    it('não deve processar nada quando SQS retorna sem Messages', async () => {
      mockSqsSend.mockResolvedValue({});

      await pollMessages();

      expect(mockSqsSend).toHaveBeenCalledTimes(1);
      expect(mockPrismaRequestUpdate).not.toHaveBeenCalled();
    });

    it('não deve quebrar quando SQS lança erro', async () => {
      mockSqsSend.mockRejectedValue(new Error('SQS unavailable'));

      await expect(pollMessages()).resolves.toBeUndefined();
    });

    it('não deve tentar deletar mensagem sem ReceiptHandle', async () => {
      mockPrismaRequestUpdate.mockResolvedValue({});
      mockPrismaRequestEventCreate.mockResolvedValue({});

      const messages: Message[] = [
        {
          MessageId: 'msg-no-receipt',
          Body: JSON.stringify({
            requestId: 'req-nr',
            type: 'feature',
            title: 'No Receipt',
            authorId: 'user-nr',
          }),
          // Sem ReceiptHandle
        },
      ];

      mockSqsSend.mockResolvedValueOnce({ Messages: messages });

      await pollMessages();

      // Apenas ReceiveMessageCommand, sem DeleteMessageCommand
      expect(mockSqsSend).toHaveBeenCalledTimes(1);
    }, 10000);

    it('erro em uma mensagem individual não deve impedir processamento das demais', async () => {
      mockPrismaRequestUpdate.mockResolvedValue({});
      mockPrismaRequestEventCreate.mockResolvedValue({});

      const messages: Message[] = [
        {
          MessageId: 'msg-fail',
          Body: 'json-invalido',
          ReceiptHandle: 'receipt-fail',
        },
        {
          MessageId: 'msg-ok',
          Body: JSON.stringify({
            requestId: 'req-ok',
            type: 'feature',
            title: 'OK Message',
            authorId: 'user-ok',
          }),
          ReceiptHandle: 'receipt-ok',
        },
      ];

      mockSqsSend
        .mockResolvedValueOnce({ Messages: messages })
        .mockResolvedValue({});

      await pollMessages();

      // A segunda mensagem deve ser processada e deletada mesmo que a primeira falhe
      // ReceiveMessageCommand + DeleteMessageCommand da segunda mensagem
      expect(mockPrismaRequestUpdate).toHaveBeenCalled();
    }, 15000);
  });

  describe('parseQueueMessage', () => {
    it('deve validar e retornar payload válido', () => {
      const payload = parseQueueMessage(
        JSON.stringify({
          requestId: 'req-1',
          type: 'bug_fix',
          title: 'Bug',
          authorId: 'user-1',
        }),
      );

      expect(payload).toEqual({
        requestId: 'req-1',
        type: 'bug_fix',
        title: 'Bug',
        authorId: 'user-1',
      });
    });

    it('deve lançar erro de validação quando faltam campos obrigatórios', () => {
      expect(() => parseQueueMessage(JSON.stringify({ requestId: 'req-1' }))).toThrow(
        'Payload inválido na mensagem SQS',
      );
    });
  });

  describe('withRetry', () => {
    it('deve tentar novamente e ter sucesso após falhas transitórias', async () => {
      const op = jest
        .fn<Promise<string>, []>()
        .mockRejectedValueOnce(new Error('erro transitório 1'))
        .mockRejectedValueOnce(new Error('erro transitório 2'))
        .mockResolvedValue('ok');

      const result = await withRetry(op, { maxAttempts: 3, baseDelayMs: 0 });

      expect(result).toBe('ok');
      expect(op).toHaveBeenCalledTimes(3);
    });

    it('deve relançar erro quando esgota tentativas', async () => {
      const op = jest.fn<Promise<string>, []>().mockRejectedValue(new Error('falha persistente'));

      await expect(withRetry(op, { maxAttempts: 2, baseDelayMs: 0 })).rejects.toThrow(
        'falha persistente',
      );
      expect(op).toHaveBeenCalledTimes(2);
    });

    it('não deve tentar novamente quando shouldRetry retorna false', async () => {
      const op = jest.fn<Promise<string>, []>().mockRejectedValue(new Error('erro fatal'));

      await expect(
        withRetry(op, { maxAttempts: 3, baseDelayMs: 0, shouldRetry: () => false }),
      ).rejects.toThrow('erro fatal');
      expect(op).toHaveBeenCalledTimes(1);
    });
  });

  describe('resiliência e falhas no processMessage', () => {
    it('deve recuperar de erro transitório no banco usando retry', async () => {
      mockPrismaRequestUpdate
        .mockRejectedValueOnce(new Error('DB timeout'))
        .mockResolvedValue({});
      mockPrismaRequestEventCreate.mockResolvedValue({});

      const message: Message = {
        MessageId: 'msg-retry',
        Body: JSON.stringify({
          requestId: 'req-retry',
          type: 'feature',
          title: 'Retry test',
          authorId: 'user-1',
        }),
        ReceiptHandle: 'receipt-retry',
      };

      await processMessage(message, {
        processingDelayMs: 0,
        maxRetries: 3,
        retryBaseDelayMs: 0,
      });

      expect(mockPrismaRequestUpdate).toHaveBeenCalledTimes(3);
      expect(mockPrismaRequestEventCreate).toHaveBeenCalledTimes(2);
    });

    it('deve marcar solicitação como failed e relançar erro quando retries se esgotam', async () => {
      mockPrismaRequestUpdate
        .mockRejectedValueOnce(new Error('DB indisponível'))
        .mockRejectedValueOnce(new Error('DB indisponível'))
        .mockResolvedValueOnce({});
      mockPrismaRequestEventCreate.mockResolvedValue({});

      const message: Message = {
        MessageId: 'msg-exhaust',
        Body: JSON.stringify({
          requestId: 'req-fail',
          type: 'bug_fix',
          title: 'Fail test',
          authorId: 'user-1',
        }),
        ReceiptHandle: 'receipt-fail',
      };

      await expect(
        processMessage(message, {
          processingDelayMs: 0,
          maxRetries: 2,
          retryBaseDelayMs: 0,
        }),
      ).rejects.toThrow('DB indisponível');

      expect(mockPrismaRequestUpdate).toHaveBeenLastCalledWith({
        where: { id: 'req-fail' },
        data: { status: 'failed' },
      });
      expect(mockPrismaRequestEventCreate).toHaveBeenCalledWith({
        data: {
          requestId: 'req-fail',
          eventType: 'status_change',
          payload: { from: 'pending', to: 'failed', reason: 'DB indisponível' },
        },
      });
    });
  });

  describe('startWorker', () => {
    it('deve encerrar o loop graciosamente quando AbortSignal é acionado', async () => {
      const controller = new AbortController();
      mockSqsSend.mockImplementation(async () => {
        controller.abort();
        return { Messages: [] };
      });

      await startWorker({
        pollIntervalMs: 0,
        signal: controller.signal,
        processOptions: { processingDelayMs: 0, retryBaseDelayMs: 0 },
      });

      expect(mockSqsSend).toHaveBeenCalledTimes(1);
    });
  });
});
