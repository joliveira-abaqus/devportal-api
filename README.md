# devportal-api

Backend API para o **DevPortal** — uma plataforma de gerenciamento de solicitações (tipo Jira simplificado) com pipeline de resolução automatizado.

[![CI - Backend](https://github.com/joliveira-abaqus/devportal-api/actions/workflows/ci.yml/badge.svg)](https://github.com/joliveira-abaqus/devportal-api/actions/workflows/ci.yml)

---

## Índice

- [Visão Geral](#visão-geral)
- [Tecnologias](#tecnologias)
- [Pré-requisitos](#pré-requisitos)
- [Quick Start](#quick-start)
- [Scripts Disponíveis](#scripts-disponíveis)
- [Variáveis de Ambiente](#variáveis-de-ambiente)
- [Estrutura do Projeto](#estrutura-do-projeto)
- [API Endpoints](#api-endpoints)
- [Modelo de Dados](#modelo-de-dados)
- [Máquina de Estados](#máquina-de-estados)
- [Testes](#testes)
- [Docker](#docker)
- [Ecossistema DevPortal](#ecossistema-devportal)
- [Contribuição](#contribuição)
- [Licença](#licença)

---

## Visão Geral

O `devportal-api` fornece uma API REST para gerenciar solicitações (bugs, features, migrações) com:

- Autenticação via JWT (cookies httpOnly)
- Upload de arquivos para S3
- Processamento assíncrono via filas SQS
- Cache de listagens com Redis (pattern cache-aside)
- Validação de payloads com Zod (schema-first)
- Monitoramento de erros com Sentry

---

## Tecnologias

| Camada         | Tecnologia                          |
| -------------- | ----------------------------------- |
| Runtime        | Node.js 20 + TypeScript 6           |
| Framework HTTP | Express 5                           |
| ORM            | Prisma 5 + PostgreSQL 16            |
| Cache          | Redis 7 (ioredis)                   |
| Storage        | AWS S3 (LocalStack em dev)          |
| Fila           | AWS SQS (LocalStack em dev)         |
| Validação      | Zod                                 |
| Testes         | Jest + Supertest (unit/integração)  |
| E2E            | Jest (config separada)              |
| Linter         | ESLint + Prettier                   |
| Monitoramento  | Sentry                              |

---

## Pré-requisitos

- **Node.js** ≥ 20
- **Docker** e **Docker Compose** (para serviços de infraestrutura)
- Repositório [`devportal-infra`](https://github.com/joliveira-abaqus/devportal-infra) rodando localmente

Os serviços de infraestrutura necessários (PostgreSQL, Redis, LocalStack) são provisionados pelo `devportal-infra`:

```bash
# No repositório devportal-infra
docker compose up -d
```

---

## Quick Start

```bash
# 1. Instalar dependências
npm ci

# 2. Copiar variáveis de ambiente
cp .env.example .env

# 3. Gerar o Prisma Client
npx prisma generate

# 4. Executar migrations
npx prisma migrate dev

# 5. Popular banco com dados de teste
npx prisma db seed

# 6. Iniciar servidor de desenvolvimento (hot-reload)
npm run dev
# → http://localhost:3001

# 7. (Opcional) Iniciar o worker SQS em outro terminal
npm run worker
```

---

## Scripts Disponíveis

| Script                   | Descrição                                  |
| ------------------------ | ------------------------------------------ |
| `npm run dev`            | Servidor de desenvolvimento com hot-reload |
| `npm run build`          | Compila TypeScript → `dist/`               |
| `npm start`             | Inicia o servidor em produção              |
| `npm run worker`         | Inicia o worker de processamento SQS       |
| `npm run lint`           | Executa ESLint                             |
| `npm run lint:fix`       | Corrige problemas de lint automaticamente  |
| `npm run format`         | Formata código com Prettier                |
| `npm test`              | Testes unitários + integração (Jest)       |
| `npm run test:e2e`       | Testes end-to-end                          |
| `npm run prisma:generate`| Regenera o Prisma Client                   |
| `npm run prisma:migrate` | Executa migrações pendentes                |
| `npm run prisma:seed`    | Popula o banco com dados de teste          |

---

## Variáveis de Ambiente

Copie `.env.example` para `.env` e ajuste conforme necessário:

| Variável              | Descrição                        | Default (dev)                                                  |
| --------------------- | -------------------------------- | -------------------------------------------------------------- |
| `DATABASE_URL`        | Connection string PostgreSQL     | `postgresql://devportal:devportal@localhost:5432/devportal`     |
| `REDIS_URL`           | Connection string Redis          | `redis://localhost:6379`                                        |
| `JWT_SECRET`          | Secret para assinar tokens JWT   | `devportal-jwt-secret-change-in-production`                    |
| `AWS_ENDPOINT`        | Endpoint AWS/LocalStack          | `http://localhost:4566`                                         |
| `AWS_REGION`          | Região AWS                       | `us-east-1`                                                    |
| `AWS_ACCESS_KEY_ID`   | Chave de acesso AWS              | `test`                                                         |
| `AWS_SECRET_ACCESS_KEY`| Secret key AWS                  | `test`                                                         |
| `S3_BUCKET`           | Bucket S3 para anexos            | `devportal-attachments`                                        |
| `SQS_QUEUE_URL`       | URL da fila SQS                  | `http://localhost:4566/000000000000/devportal-requests`         |
| `PORT`                | Porta do servidor                | `3001`                                                         |
| `NODE_ENV`            | Ambiente de execução             | `development`                                                  |
| `SENTRY_DSN`          | DSN do Sentry (opcional)         | —                                                              |

> **Nota:** Em produção, substitua `JWT_SECRET` por um valor seguro e configure credenciais AWS reais.

---

## Estrutura do Projeto

```
devportal-api/
├── prisma/
│   ├── schema.prisma       # Definição do modelo de dados
│   └── seed.ts             # Script de seed (dados de teste)
├── src/
│   ├── index.ts            # Entry point — inicia o servidor
│   ├── app.ts              # Configuração Express (middleware, rotas)
│   ├── config/
│   │   ├── database.ts     # Cliente Prisma
│   │   ├── redis.ts        # Cliente Redis (ioredis)
│   │   └── aws.ts          # Clientes S3 e SQS
│   ├── routes/
│   │   ├── health.routes.ts
│   │   ├── auth.routes.ts
│   │   └── requests.routes.ts
│   ├── controllers/
│   │   ├── auth.controller.ts
│   │   └── requests.controller.ts
│   ├── services/
│   │   ├── auth.service.ts
│   │   ├── request.service.ts
│   │   ├── storage.service.ts
│   │   └── queue.service.ts
│   ├── middleware/
│   │   ├── auth.middleware.ts      # Verificação JWT via cookie
│   │   ├── validate.middleware.ts  # Validação Zod
│   │   └── error.middleware.ts     # Handler de erros centralizado
│   ├── workers/
│   │   └── request-processor.ts    # Consumer SQS
│   └── __tests__/                  # Testes unitários e integração
├── e2e/                            # Testes end-to-end
├── .env.example
├── Dockerfile
├── package.json
└── tsconfig.json
```

---

## API Endpoints

### Health

| Método | Rota      | Auth | Descrição    |
| ------ | --------- | ---- | ------------ |
| GET    | `/health` | Não  | Health check |

### Autenticação

| Método | Rota             | Auth | Descrição                 |
| ------ | ---------------- | ---- | ------------------------- |
| POST   | `/auth/register` | Não  | Registrar novo usuário    |
| POST   | `/auth/login`    | Não  | Login (retorna cookie JWT)|
| POST   | `/auth/logout`   | Não  | Logout (limpa cookie)     |

### Solicitações (Requests)

| Método | Rota             | Auth | Descrição                          |
| ------ | ---------------- | ---- | ---------------------------------- |
| GET    | `/requests`      | Sim  | Listar solicitações (cursor-based) |
| POST   | `/requests`      | Sim  | Criar nova solicitação             |
| GET    | `/requests/:id`  | Sim  | Detalhe de uma solicitação         |
| PATCH  | `/requests/:id`  | Sim  | Atualizar solicitação              |

### Formato de Respostas

**Sucesso:**
```json
{
  "data": { "id": "uuid", "title": "...", "status": "pending" }
}
```

**Erro:**
```json
{
  "error": {
    "message": "Descrição do erro",
    "code": "VALIDATION_ERROR"
  }
}
```

Códigos de erro padronizados: `VALIDATION_ERROR`, `UNAUTHORIZED`, `NOT_FOUND`, `FORBIDDEN`.

---

## Modelo de Dados

```
┌──────────────┐       ┌──────────────────┐       ┌──────────────────┐
│    User      │       │     Request      │       │  RequestEvent    │
├──────────────┤       ├──────────────────┤       ├──────────────────┤
│ id (UUID)    │──1:N─▶│ id (UUID)        │──1:N─▶│ id (UUID)        │
│ email        │       │ title            │       │ request_id (FK)  │
│ name         │       │ description      │       │ event_type       │
│ password_hash│       │ type             │       │ payload (JSONB)  │
│ created_at   │       │ status           │       │ created_at       │
└──────────────┘       │ pr_url?          │       └──────────────────┘
                       │ attachment_s3?   │
                       │ author_id (FK)   │
                       │ created_at       │
                       │ updated_at       │
                       └──────────────────┘
```

---

## Máquina de Estados

O campo `status` de uma solicitação segue transições controladas:

```
pending → in_progress → review → done
                               → failed
```

Transições inválidas são rejeitadas com HTTP `400 Bad Request`.

---

## Testes

```bash
# Testes unitários e de integração
npm test

# Testes end-to-end (requer devportal-infra rodando)
npm run test:e2e

# Lint
npm run lint

# Build (verificação de tipos)
npm run build
```

O CI executa automaticamente `lint`, `test` e `build` em cada push/PR para `main`.

---

## Docker

O projeto inclui um **Dockerfile multi-stage** otimizado para produção:

```bash
# Build da imagem
docker build -t devportal-api .

# Executar (necessita variáveis de ambiente configuradas)
docker run -p 3001:3001 --env-file .env devportal-api
```

---

## Ecossistema DevPortal

O DevPortal é composto por 3 repositórios que devem ser iniciados nesta ordem:

| #  | Repositório                                                                            | Porta | Descrição                |
| -- | -------------------------------------------------------------------------------------- | ----- | ------------------------ |
| 1  | [`devportal-infra`](https://github.com/joliveira-abaqus/devportal-infra)               | —     | Infraestrutura (Docker)  |
| 2  | **devportal-api** (este)                                                               | 3001  | Backend REST API         |
| 3  | [`devportal-frontend`](https://github.com/joliveira-abaqus/devportal-frontend)         | 3000  | Frontend Next.js         |

---

## Contribuição

1. Crie uma branch a partir de `main` com prefixo `feature/` (ex: `feature/adicionar-endpoint-pagamento`)
2. Siga as convenções de código definidas em [AGENTS.md](./AGENTS.md)
3. Escreva testes para novas funcionalidades
4. Garanta que `npm run lint` e `npm test` passam
5. Abra um Pull Request para `main`

Todos os comentários, commits e PRs devem ser escritos em **português (BR)**.

---

## Licença

ISC

---

_Originalmente escrito e mantido por contribuidores e [Devin](https://app.devin.ai), com atualizações do time principal._
