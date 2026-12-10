import { PublicUser } from './user.service';

const WEBHOOK_TIMEOUT_MS = 5000;

export interface DelegatedRequest {
  id: string;
  title: string;
  author: PublicUser | null;
  assignee: PublicUser | null;
}

export interface DelegationWebhookPayload {
  action: 'delegated';
  requestId: string;
  requestTitle: string;
  assigneeEmail: string;
  assigneeName: string;
  authorName: string | null;
  appUrl: string | null;
}

function buildRequestUrl(requestId: string): string | null {
  const appUrl = process.env.APP_URL;
  if (!appUrl) return null;
  return `${appUrl.replace(/\/+$/, '')}/requests/${requestId}`;
}

// Envia o webhook de delegação (opcional, via DELEGATION_WEBHOOK_URL). Nunca lança.
export async function sendDelegationWebhook(request: DelegatedRequest): Promise<void> {
  const url = process.env.DELEGATION_WEBHOOK_URL;
  if (!url || !request.assignee) return;

  const payload: DelegationWebhookPayload = {
    action: 'delegated',
    requestId: request.id,
    requestTitle: request.title,
    assigneeEmail: request.assignee.email,
    assigneeName: request.assignee.name,
    authorName: request.author?.name ?? null,
    appUrl: buildRequestUrl(request.id),
  };

  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const token = process.env.DELEGATION_WEBHOOK_TOKEN;
  if (token) headers.Authorization = `Bearer ${token}`;

  try {
    const res = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(WEBHOOK_TIMEOUT_MS),
    });
    if (!res.ok) {
      console.error(`Webhook de delegação respondeu ${res.status} (solicitação ${request.id}).`);
    }
  } catch (err) {
    const reason = err instanceof Error ? err.name : 'erro desconhecido';
    console.error(`Falha ao enviar webhook de delegação (solicitação ${request.id}): ${reason}`);
  }
}

export function notifyDelegation(request: DelegatedRequest): void {
  void sendDelegationWebhook(request);
}
