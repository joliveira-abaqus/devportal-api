import {
  DeleteMessageCommand,
  ReceiveMessageCommand,
  SendMessageCommand,
} from '@aws-sdk/client-sqs';

// Mock do SQS client
const mockSend = jest.fn();
jest.mock('../config/aws', () => ({
  sqsClient: {
    send: (...args: unknown[]) => mockSend(...args),
  },
  s3Client: {},
}));

import { deleteMessage, receiveMessages, sendToQueue } from '../services/queue.service';

describe('Queue Service', () => {
  afterEach(() => {
    jest.clearAllMocks();
  });

  it('deve enviar mensagem para a fila SQS', async () => {
    mockSend.mockResolvedValue({ MessageId: 'test-message-id' });

    const result = await sendToQueue({
      requestId: 'req-123',
      type: 'bug_fix',
      title: 'Fix bug',
      authorId: 'user-123',
    });

    expect(result).toBe('test-message-id');
    expect(mockSend).toHaveBeenCalledTimes(1);

    const command = mockSend.mock.calls[0][0];
    expect(command).toBeInstanceOf(SendMessageCommand);
  });

  it('deve incluir atributos de mensagem com o tipo', async () => {
    mockSend.mockResolvedValue({ MessageId: 'test-message-id-2' });

    await sendToQueue({
      requestId: 'req-456',
      type: 'feature',
      title: 'New feature',
      authorId: 'user-456',
    });

    const command = mockSend.mock.calls[0][0];
    const input = command.input;
    expect(input.MessageAttributes.type.StringValue).toBe('feature');
  });

  it('deve propagar erros do SQS', async () => {
    mockSend.mockRejectedValue(new Error('SQS error'));

    await expect(
      sendToQueue({
        requestId: 'req-789',
        type: 'migration',
        title: 'Migration',
        authorId: 'user-789',
      }),
    ).rejects.toThrow('SQS error');
  });

  describe('receiveMessages', () => {
    it('deve retornar mensagens recebidas do SQS', async () => {
      const mockMessages = [{ MessageId: 'm-1', Body: '{}', ReceiptHandle: 'r-1' }];
      mockSend.mockResolvedValue({ Messages: mockMessages });

      const result = await receiveMessages(5, 10);

      expect(result).toEqual(mockMessages);
      const command = mockSend.mock.calls[0][0];
      expect(command).toBeInstanceOf(ReceiveMessageCommand);
      expect(command.input.MaxNumberOfMessages).toBe(5);
      expect(command.input.WaitTimeSeconds).toBe(10);
    });

    it('deve retornar lista vazia quando SQS não retorna Messages', async () => {
      mockSend.mockResolvedValue({});

      const result = await receiveMessages();

      expect(result).toEqual([]);
    });

    it('deve propagar erros ao buscar mensagens do SQS', async () => {
      mockSend.mockRejectedValue(new Error('SQS receive error'));

      await expect(receiveMessages()).rejects.toThrow('SQS receive error');
    });
  });

  describe('deleteMessage', () => {
    it('deve enviar DeleteMessageCommand com ReceiptHandle', async () => {
      mockSend.mockResolvedValue({});

      await deleteMessage('receipt-123');

      const command = mockSend.mock.calls[0][0];
      expect(command).toBeInstanceOf(DeleteMessageCommand);
      expect(command.input.ReceiptHandle).toBe('receipt-123');
    });

    it('deve propagar erros ao deletar mensagem do SQS', async () => {
      mockSend.mockRejectedValue(new Error('SQS delete error'));

      await expect(deleteMessage('receipt-err')).rejects.toThrow('SQS delete error');
    });
  });
});
