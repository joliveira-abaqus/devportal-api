import { Prisma, PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';

const prisma = new PrismaClient();

const DEFAULT_PASSWORD = 'DevPortal123!';

const ORG_USERS = [
  { key: 'dev', email: 'dev@devportal.local', name: 'Dev User' },
  { key: 'ana', email: 'ana.souza@devportal.local', name: 'Ana Souza' },
  { key: 'carlos', email: 'carlos.mendes@devportal.local', name: 'Carlos Mendes' },
  { key: 'juliana', email: 'juliana.ferreira@devportal.local', name: 'Juliana Ferreira' },
  { key: 'rafael', email: 'rafael.lima@devportal.local', name: 'Rafael Lima' },
  { key: 'mariana', email: 'mariana.costa@devportal.local', name: 'Mariana Costa' },
  { key: 'thiago', email: 'thiago.almeida@devportal.local', name: 'Thiago Almeida' },
] as const;

type UserKey = (typeof ORG_USERS)[number]['key'];

interface SeedRequest {
  id: string;
  title: string;
  description: string;
  type: 'bug_fix' | 'feature' | 'migration';
  status: 'pending' | 'in_progress' | 'review' | 'done' | 'failed';
  author: UserKey;
  assignee: UserKey | null;
  daysAgo: number;
}

const STATUS_FLOW = ['pending', 'in_progress', 'review', 'done'] as const;

const SEED_REQUESTS: SeedRequest[] = [
  {
    id: 'seed-req-0001',
    title: 'Corrigir timeout na exportação de relatórios',
    description: 'A exportação de relatórios mensais em CSV excede 30s e retorna 504 no gateway.',
    type: 'bug_fix',
    status: 'in_progress',
    author: 'ana',
    assignee: 'dev',
    daysAgo: 6,
  },
  {
    id: 'seed-req-0002',
    title: 'Adicionar SSO corporativo no login',
    description: 'Integrar o login do portal com o provedor SAML corporativo mantendo o login local.',
    type: 'feature',
    status: 'pending',
    author: 'carlos',
    assignee: 'dev',
    daysAgo: 4,
  },
  {
    id: 'seed-req-0003',
    title: 'Migrar fila de notificações para SQS FIFO',
    description: 'Mover a fila padrão para FIFO para garantir ordenação das notificações por cliente.',
    type: 'migration',
    status: 'review',
    author: 'juliana',
    assignee: 'dev',
    daysAgo: 9,
  },
  {
    id: 'seed-req-0004',
    title: 'Atualizar dependências do serviço de pagamentos',
    description: 'Atualizar SDKs AWS e bibliotecas de criptografia com vulnerabilidades reportadas.',
    type: 'migration',
    status: 'in_progress',
    author: 'dev',
    assignee: 'rafael',
    daysAgo: 3,
  },
  {
    id: 'seed-req-0005',
    title: 'Criar painel de métricas de SLA por time',
    description: 'Exibir tempo médio de resolução e volume de solicitações por time no dashboard.',
    type: 'feature',
    status: 'pending',
    author: 'dev',
    assignee: 'mariana',
    daysAgo: 2,
  },
  {
    id: 'seed-req-0006',
    title: 'Erro 500 ao anexar arquivos acima de 5MB',
    description: 'Uploads maiores que 5MB falham com erro 500 na API de anexos do portal.',
    type: 'bug_fix',
    status: 'done',
    author: 'dev',
    assignee: 'thiago',
    daysAgo: 14,
  },
  {
    id: 'seed-req-0007',
    title: 'Padronizar logs estruturados nos workers',
    description: 'Adotar formato JSON com request_id em todos os workers para correlação no Datadog.',
    type: 'feature',
    status: 'pending',
    author: 'dev',
    assignee: null,
    daysAgo: 1,
  },
  {
    id: 'seed-req-0008',
    title: 'Revisar permissões do bucket de anexos',
    description: 'Garantir que o bucket de anexos não permita leitura pública e use criptografia SSE.',
    type: 'bug_fix',
    status: 'done',
    author: 'mariana',
    assignee: 'dev',
    daysAgo: 20,
  },
  {
    id: 'seed-req-0009',
    title: 'Migrar banco de homologação para Postgres 16',
    description: 'Atualizar a instância de homologação para Postgres 16 e validar as migrations.',
    type: 'migration',
    status: 'in_progress',
    author: 'rafael',
    assignee: 'juliana',
    daysAgo: 5,
  },
  {
    id: 'seed-req-0010',
    title: 'Filtro por responsável na listagem de solicitações',
    description: 'Permitir filtrar solicitações por responsável e por autor na tela de listagem.',
    type: 'feature',
    status: 'failed',
    author: 'thiago',
    assignee: 'carlos',
    daysAgo: 11,
  },
];

function daysAgo(days: number, offsetHours = 0): Date {
  return new Date(Date.now() - days * 24 * 60 * 60 * 1000 + offsetHours * 60 * 60 * 1000);
}

function statusPath(status: SeedRequest['status']): string[] {
  if (status === 'failed') return ['pending', 'failed'];
  return STATUS_FLOW.slice(0, STATUS_FLOW.indexOf(status) + 1);
}

async function main(): Promise<void> {
  const passwordHash = await bcrypt.hash(DEFAULT_PASSWORD, 10);

  const users = {} as Record<UserKey, { id: string; name: string }>;
  for (const user of ORG_USERS) {
    const saved = await prisma.user.upsert({
      where: { email: user.email },
      update: { name: user.name },
      create: { email: user.email, name: user.name, passwordHash },
    });
    users[user.key] = { id: saved.id, name: saved.name };
  }

  for (const seed of SEED_REQUESTS) {
    const author = users[seed.author];
    const assignee = seed.assignee ? users[seed.assignee] : null;
    const createdAt = daysAgo(seed.daysAgo);

    const data = {
      title: seed.title,
      description: seed.description,
      type: seed.type,
      status: seed.status,
      authorId: author.id,
      assigneeId: assignee?.id ?? null,
      createdAt,
    };

    await prisma.request.upsert({
      where: { id: seed.id },
      update: data,
      create: { id: seed.id, ...data },
    });

    await prisma.requestEvent.deleteMany({ where: { requestId: seed.id } });

    const path = statusPath(seed.status);
    const events: Prisma.RequestEventCreateManyInput[] = path.map((to, idx) => ({
      requestId: seed.id,
      eventType: 'status_change',
      payload: { from: idx === 0 ? null : path[idx - 1], to },
      createdAt: daysAgo(seed.daysAgo, idx * 6 + (idx > 0 ? 2 : 0)),
    }));

    if (assignee) {
      events.splice(1, 0, {
        requestId: seed.id,
        eventType: 'assigned',
        payload: { from: null, to: assignee, by: author },
        createdAt: daysAgo(seed.daysAgo, 1),
      });
    }

    await prisma.requestEvent.createMany({ data: events });
  }

  console.info(
    `Seed concluído: ${ORG_USERS.length} usuários (senha ${DEFAULT_PASSWORD}) e ${SEED_REQUESTS.length} solicitações.`,
  );
}

main()
  .catch((e) => {
    console.error('Erro no seed:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
