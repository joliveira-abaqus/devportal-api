import { GetObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { Readable } from 'stream';

// Mock do cliente AWS (S3 e SQS)
const mockS3Send = jest.fn<Promise<unknown>, [unknown]>();
const mockSqsSend = jest.fn<Promise<unknown>, [unknown]>();

jest.mock('../config/aws', () => ({
  s3Client: {
    send: (command: unknown): Promise<unknown> => mockS3Send(command),
  },
  sqsClient: {
    send: (command: unknown): Promise<unknown> => mockSqsSend(command),
  },
}));

import { env } from '../config/env';
import { downloadFile, uploadFile } from '../services/storage.service';

describe('Storage Service (S3 mockado)', () => {
  afterEach((): void => {
    jest.clearAllMocks();
  });

  describe('uploadFile', () => {
    it('deve fazer upload com sucesso e enviar Bucket, Key, Body e ContentType corretos', async (): Promise<void> => {
      mockS3Send.mockResolvedValue({});
      const content = Buffer.from('conteudo-anexo');

      const key = await uploadFile('uploads/test-key.pdf', content, 'application/pdf');

      expect(key).toBe('uploads/test-key.pdf');
      expect(mockS3Send).toHaveBeenCalledTimes(1);

      const command: unknown = mockS3Send.mock.calls[0]?.[0];
      expect(command).toBeInstanceOf(PutObjectCommand);
      if (command instanceof PutObjectCommand) {
        expect(command.input.Bucket).toBe(env.S3_BUCKET);
        expect(command.input.Key).toBe('uploads/test-key.pdf');
        expect(command.input.Body).toEqual(content);
        expect(command.input.ContentType).toBe('application/pdf');
      }
    });

    it('deve propagar exceção quando o S3 falha no upload', async (): Promise<void> => {
      mockS3Send.mockRejectedValue(new Error('Bucket inexistente'));

      await expect(
        uploadFile('test-key.pdf', Buffer.from('conteudo'), 'application/pdf'),
      ).rejects.toThrow('Bucket inexistente');
    });
  });

  describe('downloadFile', () => {
    it('deve fazer download com sucesso e retornar Buffer', async (): Promise<void> => {
      const conteudo = Buffer.from('conteudo do arquivo');
      const stream = Readable.from([conteudo]);

      mockS3Send.mockResolvedValue({ Body: stream });

      const result = await downloadFile('test-key.pdf');

      expect(result).toBeInstanceOf(Buffer);
      expect(result.toString()).toBe('conteudo do arquivo');
      expect(mockS3Send).toHaveBeenCalledTimes(1);

      const command: unknown = mockS3Send.mock.calls[0]?.[0];
      expect(command).toBeInstanceOf(GetObjectCommand);
      if (command instanceof GetObjectCommand) {
        expect(command.input.Bucket).toBe(env.S3_BUCKET);
        expect(command.input.Key).toBe('test-key.pdf');
      }
    });

    it('deve propagar exceção quando o arquivo não é encontrado no S3', async (): Promise<void> => {
      mockS3Send.mockRejectedValue(new Error('NoSuchKey'));

      await expect(downloadFile('arquivo-inexistente.pdf')).rejects.toThrow('NoSuchKey');
    });

    it('deve lançar erro quando Body está ausente na resposta do S3', async (): Promise<void> => {
      mockS3Send.mockResolvedValue({ Body: undefined });

      await expect(downloadFile('vazio.pdf')).rejects.toThrow('Conteúdo indisponível');
    });

    it('deve concatenar chunks Buffer, Uint8Array e string corretamente', async (): Promise<void> => {
      const stream = Readable.from([
        Buffer.from('parte0-'),
        new Uint8Array(Buffer.from('parte1-')),
        'parte2',
      ]);
      mockS3Send.mockResolvedValue({ Body: stream });

      const result = await downloadFile('multi-chunk.txt');

      expect(result.toString()).toBe('parte0-parte1-parte2');
    });

    it('deve lançar AppError quando o stream S3 emite chunk de tipo inválido', async (): Promise<void> => {
      const invalidStream: AsyncIterable<unknown> = {
        async *[Symbol.asyncIterator](): AsyncGenerator<unknown> {
          yield { inesperado: true };
        },
      };
      mockS3Send.mockResolvedValue({ Body: invalidStream });

      await expect(downloadFile('corrompido.bin')).rejects.toThrow(
        'Formato de chunk inválido no stream S3.',
      );
    });
  });
});
