# devportal-api

Backend API do **DevPortal** — um sistema de gerenciamento de projetos e rastreamento de issues ("Jira simplificado") com pipeline de resolução automatizado.

---

## Sumário

- [Arquitetura](#arquitetura)
- [Estrutura do Projeto](#estrutura-do-projeto)
- [Requisitos](#requisitos)
- [Quick Start](#quick-start)
- [Variáveis de Ambiente](#variáveis-de-ambiente)
- [API Endpoints](#api-endpoints)
- [Modelo de Dados](#modelo-de-dados)
- [Máquina de Estados](#máquina-de-estados)
- [Scripts Disponíveis](#scripts-disponíveis)
- [Testes](#testes)
- [Convenções de Código](#convenções-de-código)
- [Contribuição](#contribuição)
- [Licença](#licença)

---

## Arquitetura

O sistema segue uma arquitetura em camadas com processamento assíncrono via filas:

```
Cliente (HTTP)
    │
    ▼
┌────────────────────────────────┐
│         Express.js             │
│  helmet · cors · cookie-parser │
├────────────────────────────────┤
│     Routes + Validate (Zod)    │
│     Auth Middleware (JWT)       │
├────────────────────────────────┤
│     Controllers                │
├────────────────────────────────┤
│     Services                   │
│  ┌──────────┬────────┬───────┐ │
│  │  Prisma  │ Redis  │  AWS  │ │
│  │ (PgSQL)  │ Cache  │ S3/SQS│ │
│  └──────────┴────────┴───────┘ │
└────────────────────────────────┘
         │              │
         ▼              ▼
    PostgreSQL     SQS Worker
                   (background)
```

**Principais componentes:**

| Componente | Tecnologia | Responsabilidade |
|---|---|---|
| Framework HTTP | Express 5 | Roteamento, middlewares, serialização |
| ORM | Prisma | Modelagem, migrações, queries tipadas |
| Banco de Dados | PostgreSQL | Persistência relacional |
| Cache | Redis (ioredis) | Cache-aside para listagens, invalidação no write |
| Armazenamento | AWS S3 | Upload de anexos das solicitações |
| Fila | AWS SQS | Processamento assíncrono (resolution pipeline) |
| Validação | Zod | Schema-first para payloads de entrada |
| Autenticação | JWT (httpOnly cookie) | Tokens stateless, expiração em 24h |
| Monitoramento | Sentry | Rastreamento de erros em produção |

Em desenvolvimento, os serviços AWS são emulados via **LocalStack**.

---

## Estrutura do Projeto

```
devportal-api/
├── prisma/
│   ├── schema.prisma          # Modelos e relações do banco
│   └── seed.ts                # Seed de dados para desenvolvimento
├── src/
│   ├── index.ts               # Entrypoint — inicializa o servidor
│   ├── app.ts                 # Configuração do Express e middlewares globais
│   ├── config/
│   │   ├── aws.ts             # Clientes S3 e SQS
│   │   ├── database.ts        # Cliente Prisma
│   │   └── redis.ts           # Cliente Redis (ioredis)
│   ├── routes/
│   │   ├── auth.routes.ts     # Rotas de autenticação
│   │   ├── health.routes.ts   # Health check (API + DB + Redis)
│   │   └── requests.routes.ts # Rotas de solicitações (CRUD)
│   ├── controllers/
│   │   ├── auth.controller.ts     # Handlers de auth (register, login, logout)
│   │   └── requests.controller.ts # Handlers de solicitações (list, get, create, update)
│   ├── services/
│   │   ├── auth.service.ts    # Lógica de registro e login (bcrypt + JWT)
│   │   ├── request.service.ts # CRUD de solicitações, cache e validação de status
│   │   ├── queue.service.ts   # Envio de mensagens para SQS
│   │   └── storage.service.ts # Upload e download de arquivos no S3
│   ├── middleware/
│   │   ├── auth.middleware.ts     # Verificação de JWT via cookie
│   │   ├── error.middleware.ts    # Error handler global (AppError)
│   │   └── validate.middleware.ts # Validação de request body via Zod
│   ├── workers/
│   │   └── request-processor.ts   # Consumidor SQS — processa solicitações em background
│   ├── types/
│   │   └── express.d.ts           # Extensão do tipo Request com campo `user`
│   └── __tests__/
│       ├── setup.ts               # Setup global dos testes
│       ├── auth.test.ts           # Testes de autenticação
│       ├── requests.test.ts       # Testes de solicitações
│       ├── health.test.ts         # Testes do health check
│       ├── queue.test.ts          # Testes do serviço de fila
│       ├── storage.test.ts        # Testes do serviço de storage
│       ├── request-processor.test.ts   # Testes do worker SQS
│       ├── error-middleware.test.ts    # Testes do error handler
│       └── validate-middleware.test.ts # Testes do validate middleware
├── e2e/
│   ├── jest.e2e.config.ts    # Configuração Jest para testes E2E
│   └── requests.e2e.test.ts  # Testes end-to-end
├── .env.example              # Template de variáveis de ambiente
├── Dockerfile                # Build multi-stage (Node 20 Alpine)
├── package.json              # Dependências e scripts
├── tsconfig.json             # Configuração TypeScript (ES2022, strict)
├── eslint.config.mjs         # ESLint + @typescript-eslint + Prettier
└── .prettierrc               # Formatação (semi, singleQuote, trailingComma: all)
```

---

## Requisitos

| Ferramenta | Versão mínima | Observação |
|---|---|---|
| **Node.js** | 20.x | Runtime da aplicação |
| **npm** | 10.x | Gerenciador de pacotes |
| **PostgreSQL** | 15+ | Banco de dados relacional |
| **Redis** | 7+ | Cache de listagens |
| **LocalStack** | 3+ | Emulação de AWS S3 e SQS em dev |
| **Docker** | 24+ | Para subir infraestrutura local via [devportal-infra](https://github.com/joliveira-abaqus/devportal-infra) |

---

## Quick Start

### 1. Subir a infraestrutura

A API depende dos serviços gerenciados pelo repositório [devportal-infra](https://github.com/joliveira-abaqus/devportal-infra):

```bash
# No repositório devportal-infra
docker compose up -d
```

Isso inicia PostgreSQL (`:5432`), Redis (`:6379`) e LocalStack (`:4566`).

### 2. Configurar e iniciar a API

```bash
# Instalar dependências
npm ci

# Copiar variáveis de ambiente
cp .env.example .env

# Gerar o Prisma Client
npx prisma generate

# Executar migrations
npx prisma migrate dev

# Executar seed (cria usuário de teste)
npx prisma db seed

# Iniciar o servidor de desenvolvimento
npm run dev
```

O servidor estará disponível em **http://localhost:3001**.

### 3. (Opcional) Iniciar o Worker SQS

```bash
npm run worker
```

O worker consome mensagens da fila e executa o pipeline de resolução automatizado.

---

## Variáveis de Ambiente

Copie `.env.example` para `.env` e ajuste conforme necessário:

| Variável | Descrição | Valor padrão |
|---|---|---|
| `DATABASE_URL` | Connection string do PostgreSQL | `postgresql://devportal:devportal@localhost:5432/devportal` |
| `REDIS_URL` | Connection string do Redis | `redis://localhost:6379` |
| `JWT_SECRET` | Secret para assinatura de tokens JWT | `devportal-jwt-secret-change-in-production` |
| `AWS_ENDPOINT` | Endpoint da AWS / LocalStack | `http://localhost:4566` |
| `AWS_REGION` | Região AWS | `us-east-1` |
| `AWS_ACCESS_KEY_ID` | Chave de acesso AWS | `test` |
| `AWS_SECRET_ACCESS_KEY` | Secret de acesso AWS | `test` |
| `S3_BUCKET` | Nome do bucket S3 para anexos | `devportal-attachments` |
| `SQS_QUEUE_URL` | URL da fila SQS | `http://localhost:4566/000000000000/devportal-requests` |
| `PORT` | Porta do servidor HTTP | `3001` |
| `NODE_ENV` | Ambiente de execução | `development` |
| `SENTRY_DSN` | DSN do Sentry para monitoramento | *(opcional)* |

> **Atenção:** Em produção, defina `JWT_SECRET` com um valor forte e exclusivo.

---

## API Endpoints

### Autenticação

| Método | Rota | Auth | Descrição |
|---|---|---|---|
| `POST` | `/auth/register` | Não | Registrar novo usuário |
| `POST` | `/auth/login` | Não | Login (retorna cookie JWT httpOnly) |
| `POST` | `/auth/logout` | Não | Logout (limpa cookie) |

**Registro — `POST /auth/register`**

```json
// Request body
{
  "email": "usuario@email.com",
  "name": "Nome do Usuário",
  "password": "minimo8chars"
}

// Response 201
{
  "data": { "id": "uuid", "email": "usuario@email.com", "name": "Nome do Usuário" }
}
```

**Login — `POST /auth/login`**

```json
// Request body
{ "email": "usuario@email.com", "password": "minimo8chars" }

// Response 200 (+ Set-Cookie: token=<jwt>; HttpOnly)
{
  "data": { "id": "uuid", "email": "usuario@email.com", "name": "Nome do Usuário" }
}
```

### Health Check

| Método | Rota | Auth | Descrição |
|---|---|---|---|
| `GET` | `/health` | Não | Status da API, banco e Redis |

```json
// Response 200
{ "data": { "api": "ok", "database": "ok", "redis": "ok" } }
```

### Solicitações (Requests)

Todos os endpoints abaixo exigem autenticação via cookie JWT.

| Método | Rota | Descrição |
|---|---|---|
| `GET` | `/requests` | Listar solicitações (paginação cursor-based) |
| `POST` | `/requests` | Criar nova solicitação |
| `GET` | `/requests/:id` | Detalhe de uma solicitação (inclui eventos) |
| `PATCH` | `/requests/:id` | Atualizar status ou vincular PR |

**Criar solicitação — `POST /requests`**

```json
// Request body
{
  "title": "Título da solicitação",
  "description": "Descrição detalhada com no mínimo 10 caracteres",
  "type": "bug_fix | feature | migration",
  "attachmentS3": "chave-s3-opcional"
}

// Response 201
{ "data": { "id": "uuid", "title": "...", "status": "pending", "author": { ... }, ... } }
```

**Listar solicitações — `GET /requests`**

| Query Param | Tipo | Padrão | Descrição |
|---|---|---|---|
| `cursor` | `string` | — | ID da última solicitação (paginação) |
| `limit` | `number` | `20` | Quantidade por página |

```json
// Response 200
{
  "data": [ { "id": "...", "title": "...", "status": "...", "author": { ... } } ],
  "nextCursor": "uuid-ou-null"
}
```

**Atualizar solicitação — `PATCH /requests/:id`**

```json
// Request body (campos opcionais)
{
  "status": "in_progress",
  "prUrl": "https://github.com/org/repo/pull/1"
}

// Response 200
{ "data": { "id": "...", "status": "in_progress", ... } }
```

### Respostas de Erro

Todas as respostas de erro seguem o formato:

```json
{
  "error": {
    "message": "Descrição do erro",
    "code": "CODIGO_ERRO"
  }
}
```

| Código | HTTP | Descrição |
|---|---|---|
| `VALIDATION_ERROR` | 400 | Falha na validação Zod do payload |
| `EMAIL_EXISTS` | 400 | Email já cadastrado |
| `INVALID_STATUS` | 400 | Status de solicitação inválido |
| `INVALID_TRANSITION` | 400 | Transição de status não permitida |
| `UNAUTHORIZED` | 401 | Token JWT ausente ou expirado |
| `INVALID_CREDENTIALS` | 401 | Email ou senha incorretos |
| `NOT_FOUND` | 404 | Recurso não encontrado |
| `INTERNAL_ERROR` | 500 | Erro interno do servidor |

---

## Modelo de Dados

O esquema é gerenciado pelo Prisma ORM. Veja o schema completo em [`prisma/schema.prisma`](./prisma/schema.prisma).

| Modelo | Tabela | Descrição |
|---|---|---|
| **User** | `users` | Usuários do sistema (email, nome, senha hash) |
| **Request** | `requests` | Solicitações (título, descrição, tipo, status, PR URL, anexo S3) |
| **RequestEvent** | `request_events` | Log imutável de eventos (mudança de status, PR vinculado) |

**Relações:**
- `User` 1:N `Request` (um usuário pode ter várias solicitações)
- `Request` 1:N `RequestEvent` (uma solicitação possui vários eventos)

---

## Máquina de Estados

Cada solicitação segue o ciclo de vida abaixo:

```
pending ──▶ in_progress ──▶ review ──▶ done
   │              │              │
   └──▶ failed    └──▶ failed   └──▶ failed
```

- `pending` — Solicitação criada, aguardando processamento
- `in_progress` — Worker SQS iniciou o processamento
- `review` — Processamento concluído, aguardando revisão
- `done` — Solicitação finalizada com sucesso
- `failed` — Falha em qualquer etapa

Transições inválidas são rejeitadas com HTTP `400` e código `INVALID_TRANSITION`.

---

## Scripts Disponíveis

| Script | Comando | Descrição |
|---|---|---|
| `dev` | `npm run dev` | Servidor de desenvolvimento com hot-reload (tsx watch) |
| `build` | `npm run build` | Compilação TypeScript → `dist/` |
| `start` | `npm start` | Inicia o servidor em produção (`node dist/index.js`) |
| `worker` | `npm run worker` | Inicia o worker SQS em background |
| `lint` | `npm run lint` | Executa ESLint |
| `lint:fix` | `npm run lint:fix` | ESLint com correção automática |
| `format` | `npm run format` | Formata código com Prettier |
| `test` | `npm test` | Testes unitários + integração (Jest) |
| `test:e2e` | `npm run test:e2e` | Testes end-to-end (requer devportal-infra) |
| `prisma:generate` | `npm run prisma:generate` | Gera o Prisma Client |
| `prisma:migrate` | `npm run prisma:migrate` | Executa migrações do banco |
| `prisma:seed` | `npm run prisma:seed` | Popula o banco com dados de teste |

---

## Testes

### Testes unitários e de integração

```bash
npm test
```

Utiliza **Jest** com `ts-jest`. Os testes ficam em `src/__tests__/` e cobrem:

- Autenticação (registro, login, validação de JWT)
- CRUD de solicitações
- Validação de transições de status
- Serviço de fila (SQS)
- Serviço de storage (S3)
- Worker de processamento
- Middlewares (error handler, validação Zod)
- Health check

### Testes end-to-end

```bash
npm run test:e2e
```

Requer a infraestrutura local rodando via [devportal-infra](https://github.com/joliveira-abaqus/devportal-infra). Os testes E2E validam o fluxo completo de criação e gerenciamento de solicitações.

### Cobertura

```bash
npx jest --coverage
```

O relatório é gerado no diretório `coverage/`.

---

## Convenções de Código

- **TypeScript strict** — Proibido `any`; usar `unknown` com type guards
- **Tipos de retorno** — Todas as funções devem declarar o tipo de retorno explicitamente
- **Validação** — Schema-first com Zod no middleware `validate`
- **Erros** — Nunca engolir silenciosamente; sempre logar ou relançar via `AppError`
- **Respostas** — Sucesso: `{ data: T }` · Erro: `{ error: { message, code } }`
- **Lint** — ESLint com `@typescript-eslint` (`npm run lint`)
- **Formatação** — Prettier: `semi`, `singleQuote`, `trailingComma: all` (`npm run format`)

Para mais detalhes, consulte [AGENTS.md](./AGENTS.md) e [REVIEW.md](./REVIEW.md).

---

## Contribuição

1. Crie uma branch a partir de `main` com o prefixo `feature/` (ex: `feature/adicionar-endpoint-pagamento`)
2. Siga as [convenções de código](#convenções-de-código) e o guia em [REVIEW.md](./REVIEW.md)
3. Escreva testes para novas funcionalidades
4. Garanta que `npm run lint` e `npm test` passam
5. Abra um Pull Request com descrição em português

---

## Licença

ISC

---

_Originally written and maintained by contributors and [Devin](https://app.devin.ai), with updates from the core team._
