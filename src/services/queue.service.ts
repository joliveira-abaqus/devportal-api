import {
  DeleteMessageCommand,
  Message,
  ReceiveMessageCommand,
  SendMessageCommand,
} from '@aws-sdk/client-sqs';
import { sqsClient } from '../config/aws';
import { env } from '../config/env';
import { QueueMessage } from '../types';

export type { QueueMessage };

const DEFAULT_MAX_MESSAGES = 10;
const DEFAULT_WAIT_TIME_SECONDS = 20;

export async function sendToQueue(message: QueueMessage): Promise<string | undefined> {
  const command = new SendMessageCommand({
    QueueUrl: env.SQS_QUEUE_URL,
    MessageBody: JSON.stringify(message),
    MessageAttributes: {
      type: {
        DataType: 'String',
        StringValue: message.type,
      },
    },
  });

  try {
    const result = await sqsClient.send(command);
    console.info(`Mensagem enviada para SQS: ${result.MessageId}`);
    return result.MessageId;
  } catch (err: unknown) {
    console.error(`Erro ao enviar mensagem para SQS (request ${message.requestId}):`, err);
    throw err;
  }
}

export async function receiveMessages(
  maxNumberOfMessages = DEFAULT_MAX_MESSAGES,
  waitTimeSeconds = DEFAULT_WAIT_TIME_SECONDS,
): Promise<Message[]> {
  const command = new ReceiveMessageCommand({
    QueueUrl: env.SQS_QUEUE_URL,
    MaxNumberOfMessages: maxNumberOfMessages,
    WaitTimeSeconds: waitTimeSeconds,
  });

  try {
    const response = await sqsClient.send(command);
    return response.Messages ?? [];
  } catch (err: unknown) {
    console.error('Erro ao buscar mensagens do SQS:', err);
    throw err;
  }
}

export async function deleteMessage(receiptHandle: string): Promise<void> {
  const command = new DeleteMessageCommand({
    QueueUrl: env.SQS_QUEUE_URL,
    ReceiptHandle: receiptHandle,
  });

  try {
    await sqsClient.send(command);
  } catch (err: unknown) {
    console.error('Erro ao remover mensagem do SQS:', err);
    throw err;
  }
}
