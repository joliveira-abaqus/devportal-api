# devportal-api

Backend API for DevPortal — a simplified Jira featuring an automated resolution pipeline for managing technical requests, status tracking, and file attachments.

---

## Table of Contents

- [Overview](#overview)
- [Architecture](#architecture)
- [Tech Stack](#tech-stack)
- [Prerequisites](#prerequisites)
- [Quick Start](#quick-start)
- [Project Structure](#project-structure)
- [Data Models](#data-models)
- [State Machine](#state-machine)
- [API Endpoints](#api-endpoints)
- [API Response Format](#api-response-format)
- [Caching Strategy](#caching-strategy)
- [Authentication](#authentication)
- [Environment Variables](#environment-variables)
- [Scripts](#scripts)
- [Testing](#testing)
- [Related Repositories](#related-repositories)
- [Contributing](#contributing)
- [License](#license)

---

## Overview

**devportal-api** powers the DevPortal platform — a project management tool designed for development teams that need a streamlined workflow to create, track, and resolve technical requests (bugs, features, migrations). Requests move through a defined state machine (`pending → in_progress → review → done/failed`), with background workers processing SQS messages for automated transitions.

Key capabilities:

- **CRUD for requests** with cursor-based pagination and filtering
- **File attachments** via AWS S3 (LocalStack in development)
- **Async processing** via SQS workers for the resolution pipeline
- **Redis caching** with cache-aside pattern for optimized reads
- **JWT authentication** via httpOnly cookies
- **Structured error handling** with centralized `AppError` class and Zod schema validation

---

## Architecture

```
┌────────────┐       ┌─────────────────┐       ┌────────────┐
│  Frontend   │──────▶│  devportal-api   │──────▶│ PostgreSQL │
│ (Next.js)   │ HTTP  │  (Express + TS)  │ ORM   │  (Prisma)  │
└────────────┘       └──────┬──┬────────┘       └────────────┘
                            │  │
                   ┌────────┘  └────────┐
                   ▼                    ▼
             ┌──────────┐        ┌──────────┐
             │  Redis    │        │  AWS S3   │
             │  (cache)  │        │ (uploads) │
             └──────────┘        └──────────┘
                                       │
                   ┌───────────────────┘
                   ▼
             ┌──────────┐        ┌──────────────┐
             │  AWS SQS  │──────▶│  SQS Worker   │
             │  (queue)  │       │ (processor)   │
             └──────────┘        └──────────────┘
```

### State Machine

Requests follow a strict state machine. Invalid transitions are rejected with HTTP 400.

```
┌─────────┐     ┌─────────────┐     ┌────────┐     ┌──────┐
│ pending  │────▶│ in_progress  │────▶│ review │────▶│ done │
└─────────┘     └─────────────┘     └────┬───┘     └──────┘
                                         │
                                         └────────▶┌────────┐
                                                   │ failed │
                                                   └────────┘
```

### Cache Pattern

The API implements **cache-aside** (lazy-loading) with Redis:

1. **Read path** — check Redis first; on cache miss, query PostgreSQL and populate cache
2. **Write path** — persist to PostgreSQL, then invalidate the corresponding Redis keys

This ensures read-heavy endpoints (e.g., request listings) remain fast while writes stay consistent.

---

## Tech Stack

| Category       | Technology                          |
|----------------|-------------------------------------|
| Runtime        | Node.js 20                          |
| Framework      | Express 5                           |
| Language       | TypeScript                          |
| ORM            | Prisma                              |
| Database       | PostgreSQL                          |
| Cache          | Redis (ioredis)                     |
| Cloud Storage  | AWS S3                              |
| Message Queue  | AWS SQS                             |
| Validation     | Zod                                 |
| Auth           | JWT (jsonwebtoken) + httpOnly cookie |
| Monitoring     | Sentry                              |
| Testing        | Jest + Supertest                    |
| Linting        | ESLint + Prettier                   |

---

## Prerequisites

| Dependency                                                           | Version  |
|----------------------------------------------------------------------|----------|
| [Node.js](https://nodejs.org/)                                       | 20.x     |
| [Docker](https://www.docker.com/) & Docker Compose                   | Latest   |
| [`devportal-infra`](https://github.com/joliveira-abaqus/devportal-infra) | —    |

The backend depends on infrastructure services defined in [`devportal-infra`](https://github.com/joliveira-abaqus/devportal-infra). Start them first:

```bash
# Inside the devportal-infra repository
docker compose up -d
```

This spins up:

| Service     | Port   | Purpose                                  |
|-------------|--------|------------------------------------------|
| PostgreSQL  | `5432` | Primary data store                       |
| Redis       | `6379` | Cache layer                              |
| LocalStack  | `4566` | AWS S3 & SQS emulation for local dev     |

---

## Quick Start

```bash
# 1. Clone the repository
git clone https://github.com/joliveira-abaqus/devportal-api.git
cd devportal-api

# 2. Install dependencies
npm ci

# 3. Set up environment variables
cp .env.example .env

# 4. Generate the Prisma client
npx prisma generate

# 5. Run database migrations
npx prisma migrate dev

# 6. Seed the database (creates a test user)
npx prisma db seed

# 7. Start the development server
npm run dev
# ⇒ Server running at http://localhost:3001

# 8. (Optional) Start the SQS worker in a separate terminal
npm run worker
```

> **Test user credentials (dev only):**  
> Email: `dev@devportal.local` — Password: `DevPortal123!`

---

## Project Structure

```
src/
├── index.ts           # Entry point — server bootstrap and dependency init
├── app.ts             # Express configuration (middleware stack, route mounting)
├── config/            # Infrastructure clients
│   ├── prisma.ts      #   Prisma client singleton
│   ├── redis.ts       #   Redis (ioredis) connection
│   └── aws.ts         #   S3 and SQS client setup
├── routes/            # Route definitions (grouped by domain)
├── controllers/       # HTTP handlers — parse request, call service, send response
├── services/          # Business logic — storage, queues, status transitions
├── middleware/         # Cross-cutting concerns
│   ├── auth.ts        #   JWT verification from httpOnly cookie
│   ├── validate.ts    #   Zod schema enforcement (schema-first validation)
│   └── error.ts       #   Centralized error handler (AppError → JSON response)
├── types/             # Shared TypeScript type definitions
├── workers/           # Background processors
│   └── request-processor.ts  # SQS consumer for the resolution pipeline
└── __tests__/         # Unit and integration test suites
```

---

## Data Models

The API uses three core entities managed by Prisma:

### User

| Field          | Type     | Notes           |
|----------------|----------|-----------------|
| `id`           | UUID     | Primary key     |
| `email`        | string   | Unique          |
| `name`         | string   |                 |
| `password_hash`| string   | bcrypt hash     |
| `created_at`   | DateTime |                 |

### Request

| Field           | Type     | Notes                                |
|-----------------|----------|--------------------------------------|
| `id`            | UUID     | Primary key                          |
| `title`         | string   |                                      |
| `description`   | string   |                                      |
| `type`          | enum     | `bug_fix`, `feature`, `migration`    |
| `status`        | enum     | `pending`, `in_progress`, `review`, `done`, `failed` |
| `pr_url`        | string?  | Validated GitHub URL                 |
| `attachment_s3` | string?  | S3 object key                        |
| `author_id`     | UUID     | FK → User                           |
| `created_at`    | DateTime |                                      |
| `updated_at`    | DateTime |                                      |

### RequestEvent

| Field        | Type     | Notes                                        |
|--------------|----------|----------------------------------------------|
| `id`         | UUID     | Primary key                                  |
| `request_id` | UUID     | FK → Request                                |
| `event_type` | string   | e.g., `status_change`, `comment`, `pr_linked`|
| `payload`    | JSONB    | Flexible structured data                     |
| `created_at` | DateTime |                                               |

---

## State Machine

Every `Request` follows a strict lifecycle:

```
pending ──▶ in_progress ──▶ review ──▶ done
                                  └──▶ failed
```

- **`pending`** — Initial state upon creation
- **`in_progress`** — Work has started
- **`review`** — Awaiting code review / approval
- **`done`** — Successfully resolved
- **`failed`** — Resolution failed or was rejected

Invalid transitions (e.g., `pending → done`) return `400 Bad Request`.

---

## API Endpoints

All endpoints return JSON. Authenticated routes require a valid JWT cookie.

| Method  | Route              | Auth | Description                             |
|---------|--------------------|------|-----------------------------------------|
| `GET`   | `/health`          | No   | Health check                            |
| `POST`  | `/auth/register`   | No   | Register a new user                     |
| `POST`  | `/auth/login`      | No   | Login (sets httpOnly JWT cookie)        |
| `POST`  | `/auth/logout`     | No   | Logout (clears JWT cookie)             |
| `GET`   | `/requests`        | Yes  | List requests (cursor-based pagination) |
| `POST`  | `/requests`        | Yes  | Create a new request                    |
| `GET`   | `/requests/:id`    | Yes  | Get request details with events         |
| `PATCH` | `/requests/:id`    | Yes  | Update request (status, PR URL, etc.)   |

---

## API Response Format

### Success

```json
{
  "data": {
    "id": "uuid",
    "title": "Fix login redirect",
    "status": "pending"
  }
}
```

### Error

```json
{
  "error": {
    "message": "Invalid status transition",
    "code": "VALIDATION_ERROR"
  }
}
```

**Standard error codes:**

| Code               | HTTP Status | Meaning                        |
|--------------------|-------------|--------------------------------|
| `VALIDATION_ERROR` | 400         | Request payload failed schema  |
| `UNAUTHORIZED`     | 401         | Missing or expired JWT         |
| `NOT_FOUND`        | 404         | Resource does not exist        |
| `INTERNAL_ERROR`   | 500         | Unexpected server error        |

---

## Caching Strategy

The API uses a **cache-aside** pattern with Redis for read-heavy endpoints:

```
GET /requests
  ├─ Cache HIT  → return cached JSON
  └─ Cache MISS → query PostgreSQL → store in Redis → return

PATCH /requests/:id
  └─ Update PostgreSQL → invalidate Redis cache keys
```

- **TTL**: configurable per resource type
- **Invalidation**: triggered on every write operation to ensure consistency
- **Scope**: request listings and individual request lookups

---

## Authentication

Authentication uses **JWT tokens** stored in **httpOnly cookies**:

1. `POST /auth/login` — validates credentials, returns a signed JWT in a `Set-Cookie` header
2. Subsequent requests include the cookie automatically (browser-managed)
3. The `auth` middleware extracts and verifies the token on protected routes
4. `POST /auth/logout` — clears the cookie

> Tokens are signed with `JWT_SECRET`. **In production, use a strong, unique secret.**

---

## Environment Variables

Copy `.env.example` to `.env` and adjust as needed:

| Variable              | Description                          | Default (dev)                                                  |
|-----------------------|--------------------------------------|----------------------------------------------------------------|
| `DATABASE_URL`        | PostgreSQL connection string         | `postgresql://devportal:devportal@localhost:5432/devportal`     |
| `REDIS_URL`           | Redis connection string              | `redis://localhost:6379`                                       |
| `JWT_SECRET`          | Secret for signing JWT tokens        | `devportal-jwt-secret-change-in-production`                    |
| `AWS_ENDPOINT`        | AWS / LocalStack endpoint            | `http://localhost:4566`                                        |
| `AWS_REGION`          | AWS region                           | `us-east-1`                                                    |
| `AWS_ACCESS_KEY_ID`   | AWS access key                       | `test`                                                         |
| `AWS_SECRET_ACCESS_KEY`| AWS secret key                      | `test`                                                         |
| `S3_BUCKET`           | S3 bucket name for attachments       | `devportal-attachments`                                        |
| `SQS_QUEUE_URL`       | SQS queue URL for request processing | `http://localhost:4566/000000000000/devportal-requests`        |
| `PORT`                | Server port                          | `3001`                                                         |
| `NODE_ENV`            | Environment                          | `development`                                                  |
| `SENTRY_DSN`          | Sentry DSN for error monitoring      | *(optional)*                                                   |

---

## Scripts

| Script             | Description                                |
|--------------------|--------------------------------------------|
| `npm run dev`      | Development server with hot-reload (tsx)   |
| `npm run build`    | Compile TypeScript → `dist/`               |
| `npm start`        | Start production server from `dist/`       |
| `npm run worker`   | Start the SQS background worker            |
| `npm run lint`     | Run ESLint checks                          |
| `npm run lint:fix` | Auto-fix ESLint issues                     |
| `npm run format`   | Format code with Prettier                  |
| `npm test`         | Run unit + integration tests (Jest)        |
| `npm run test:e2e` | Run end-to-end tests (requires infra)      |

---

## Testing

```bash
# Unit + integration tests
npm test

# End-to-end tests (requires devportal-infra running)
npm run test:e2e

# Lint check
npm run lint

# Build check
npm run build
```

The project uses **Jest** with **ts-jest** for unit and integration tests, and **Supertest** for HTTP assertion. E2E tests require the full infrastructure stack from `devportal-infra`.

---

## Related Repositories

| Repository | Description |
|------------|-------------|
| [`devportal-frontend`](https://github.com/joliveira-abaqus/devportal-frontend) | Next.js frontend application |
| [`devportal-infra`](https://github.com/joliveira-abaqus/devportal-infra) | Docker Compose infrastructure (PostgreSQL, Redis, LocalStack) |

---

## Contributing

1. Fork the repository
2. Create a feature branch (`git checkout -b feature/my-feature`)
3. Follow the code conventions outlined in [AGENTS.md](./AGENTS.md)
4. Ensure `npm run lint` and `npm test` pass
5. Commit your changes with a descriptive message
6. Open a Pull Request against `main`

For detailed architecture, coding conventions, and review guidelines, see:

- [AGENTS.md](./AGENTS.md) — Architecture and code conventions
- [REVIEW.md](./REVIEW.md) — Code review guidelines
- [SKILL.md](./SKILL.md) — Automation skills

---

## License

ISC

---

Originally written and maintained by contributors and [Devin](https://app.devin.ai), with updates from the core team.
