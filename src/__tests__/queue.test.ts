import {
  DeleteMessageCommand,
  ReceiveMessageCommand,
  SendMessageCommand,
} from '@aws-sdk/client-sqs';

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

import { env } from '../config/env';
import { deleteMessage, receiveMessages, sendToQueue } from '../services/queue.service';

describe('Queue Service (SQS mockado)', () => {
  afterEach((): void => {
    jest.clearAllMocks();
  });

  describe('sendToQueue', () => {
    it('deve enviar mensagem para a fila SQS com QueueUrl e MessageBody corretos', async (): Promise<void> => {
      mockSqsSend.mockResolvedValue({ MessageId: 'test-message-id' });
      const payload = {
        requestId: 'req-123',
        type: 'bug_fix',
        title: 'Fix bug',
        authorId: 'user-123',
      };

      const result = await sendToQueue(payload);

      expect(result).toBe('test-message-id');
      expect(mockSqsSend).toHaveBeenCalledTimes(1);

      const command: unknown = mockSqsSend.mock.calls[0]?.[0];
      expect(command).toBeInstanceOf(SendMessageCommand);
      if (command instanceof SendMessageCommand) {
        expect(command.input.QueueUrl).toBe(env.SQS_QUEUE_URL);
        expect(command.input.MessageBody).toBe(JSON.stringify(payload));
        expect(command.input.MessageAttributes?.type?.StringValue).toBe('bug_fix');
      }
    });

    it('deve incluir atributos de mensagem com o tipo', async (): Promise<void> => {
      mockSqsSend.mockResolvedValue({ MessageId: 'test-message-id-2' });

      await sendToQueue({
        requestId: 'req-456',
        type: 'feature',
        title: 'New feature',
        authorId: 'user-456',
      });

      const command: unknown = mockSqsSend.mock.calls[0]?.[0];
      expect(command).toBeInstanceOf(SendMessageCommand);
      if (command instanceof SendMessageCommand) {
        expect(command.input.MessageAttributes?.type?.DataType).toBe('String');
        expect(command.input.MessageAttributes?.type?.StringValue).toBe('feature');
      }
    });

    it('deve retornar undefined quando SQS não devolve MessageId', async (): Promise<void> => {
      mockSqsSend.mockResolvedValue({});

      const result = await sendToQueue({
        requestId: 'req-no-id',
        type: 'migration',
        title: 'Sem MessageId',
        authorId: 'user-1',
      });

      expect(result).toBeUndefined();
    });

    it('deve propagar erros do SQS', async (): Promise<void> => {
      mockSqsSend.mockRejectedValue(new Error('SQS error'));

      await expect(
        sendToQueue({
          requestId: 'req-789',
          type: 'migration',
          title: 'Migration',
          authorId: 'user-789',
        }),
      ).rejects.toThrow('SQS error');
    });
  });

  describe('receiveMessages', () => {
    it('deve retornar mensagens recebidas do SQS com parâmetros customizados', async (): Promise<void> => {
      const mockMessages = [{ MessageId: 'm-1', Body: '{}', ReceiptHandle: 'r-1' }];
      mockSqsSend.mockResolvedValue({ Messages: mockMessages });

      const result = await receiveMessages(5, 10);

      expect(result).toEqual(mockMessages);
      const command: unknown = mockSqsSend.mock.calls[0]?.[0];
      expect(command).toBeInstanceOf(ReceiveMessageCommand);
      if (command instanceof ReceiveMessageCommand) {
        expect(command.input.QueueUrl).toBe(env.SQS_QUEUE_URL);
        expect(command.input.MaxNumberOfMessages).toBe(5);
        expect(command.input.WaitTimeSeconds).toBe(10);
      }
    });

    it('deve aplicar valores padrão (10 mensagens, 20s wait time) e retornar lista vazia quando sem Messages', async (): Promise<void> => {
      mockSqsSend.mockResolvedValue({});

      const result = await receiveMessages();

      expect(result).toEqual([]);
      const command: unknown = mockSqsSend.mock.calls[0]?.[0];
      expect(command).toBeInstanceOf(ReceiveMessageCommand);
      if (command instanceof ReceiveMessageCommand) {
        expect(command.input.MaxNumberOfMessages).toBe(10);
        expect(command.input.WaitTimeSeconds).toBe(20);
      }
    });

    it('deve propagar erros ao buscar mensagens do SQS', async (): Promise<void> => {
      mockSqsSend.mockRejectedValue(new Error('SQS receive error'));

      await expect(receiveMessages()).rejects.toThrow('SQS receive error');
    });
  });

  describe('deleteMessage', () => {
    it('deve enviar DeleteMessageCommand com QueueUrl e ReceiptHandle', async (): Promise<void> => {
      mockSqsSend.mockResolvedValue({});

      await deleteMessage('receipt-123');

      const command: unknown = mockSqsSend.mock.calls[0]?.[0];
      expect(command).toBeInstanceOf(DeleteMessageCommand);
      if (command instanceof DeleteMessageCommand) {
        expect(command.input.QueueUrl).toBe(env.SQS_QUEUE_URL);
        expect(command.input.ReceiptHandle).toBe('receipt-123');
      }
    });

    it('deve propagar erros ao deletar mensagem do SQS', async (): Promise<void> => {
      mockSqsSend.mockRejectedValue(new Error('SQS delete error'));

      await expect(deleteMessage('receipt-err')).rejects.toThrow('SQS delete error');
    });
  });
});
