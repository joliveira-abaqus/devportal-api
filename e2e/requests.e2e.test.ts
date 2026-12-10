import request from 'supertest';
import app from '../src/app';
import prisma from '../src/config/database';
import { env } from '../src/config/env';
import redis from '../src/config/redis';
import { ERROR_CODES } from '../src/types';

const TEST_USER = {
  email: 'dev@devportal.local',
  password: 'DevPortal123!',
};

function extractCookie(setCookieHeader: string | string[] | undefined): string {
  if (Array.isArray(setCookieHeader)) {
    return setCookieHeader[0] ?? '';
  }
  return setCookieHeader ?? '';
}

describe('E2E: Fluxo completo da API DevPortal', () => {
  let authCookie = '';
  let secondUserCookie = '';
  let secondUserId = '';
  let thirdUserCookie = '';
  let createdRequestId = '';
  const uniqueSuffix = Date.now();
  const secondUserEmail = `e2e-second-${uniqueSuffix}@devportal.local`;
  const thirdUserEmail = `e2e-third-${uniqueSuffix}@devportal.local`;

  afterAll(async (): Promise<void> => {
    await redis.quit();
    await prisma.$disconnect();
  });

  describe('Health e rotas públicas', () => {
    it('GET /health deve retornar 200 com api, database e redis ok', async (): Promise<void> => {
      const res = await request(app).get('/health');

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        data: {
          api: 'ok',
          database: 'ok',
          redis: 'ok',
        },
      });
    });

    it('deve retornar 404 NOT_FOUND para rota inexistente', async (): Promise<void> => {
      const res = await request(app).get('/rota-inexistente-e2e');

      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe(ERROR_CODES.NOT_FOUND);
    });
  });

  describe('Autenticação (/auth/register, /auth/login, /auth/logout)', () => {
    it('POST /auth/register deve registrar novos usuários (201) e rejeitar duplicado (400)', async (): Promise<void> => {
      const resSecond = await request(app).post('/auth/register').send({
        email: secondUserEmail,
        name: 'Usuário E2E Dois',
        password: 'Password123!',
      });

      expect(resSecond.status).toBe(201);
      expect(resSecond.body.data).toEqual(
        expect.objectContaining({
          email: secondUserEmail,
          name: 'Usuário E2E Dois',
        }),
      );
      secondUserId = resSecond.body.data.id;
      secondUserCookie = extractCookie(resSecond.headers['set-cookie']);
      expect(secondUserCookie).toContain('token=');

      const resThird = await request(app).post('/auth/register').send({
        email: thirdUserEmail,
        name: 'Usuário E2E Três',
        password: 'Password123!',
      });
      expect(resThird.status).toBe(201);
      thirdUserCookie = extractCookie(resThird.headers['set-cookie']);

      const dupRes = await request(app).post('/auth/register').send({
        email: secondUserEmail,
        name: 'Duplicado',
        password: 'Password123!',
      });
      expect(dupRes.status).toBe(400);
      expect(dupRes.body.error.code).toBe(ERROR_CODES.EMAIL_EXISTS);
    });

    it('POST /auth/login deve autenticar o usuário de teste (200) e rejeitar senha inválida (401)', async (): Promise<void> => {
      const badRes = await request(app).post('/auth/login').send({
        email: TEST_USER.email,
        password: 'SenhaErrada123!',
      });
      expect(badRes.status).toBe(401);
      expect(badRes.body.error.code).toBe(ERROR_CODES.INVALID_CREDENTIALS);

      const res = await request(app).post('/auth/login').send(TEST_USER);

      expect(res.status).toBe(200);
      expect(res.body.data).toHaveProperty('id');
      expect(res.body.data.email).toBe(TEST_USER.email);

      authCookie = extractCookie(res.headers['set-cookie']);
      expect(authCookie).toContain('token=');
    });
  });

  describe('Usuários (/users)', () => {
    it('GET /users deve rejeitar sem auth (401) e listar usuários públicos autenticado (200)', async (): Promise<void> => {
      const unauthRes = await request(app).get('/users');
      expect(unauthRes.status).toBe(401);
      expect(unauthRes.body.error.code).toBe(ERROR_CODES.UNAUTHORIZED);

      const res = await request(app).get('/users').set('Cookie', authCookie);

      expect(res.status).toBe(200);
      expect(Array.isArray(res.body.data)).toBe(true);
      expect(res.body.data.length).toBeGreaterThanOrEqual(2);
      expect(res.body.data[0]).toHaveProperty('id');
      expect(res.body.data[0]).toHaveProperty('name');
      expect(res.body.data[0]).toHaveProperty('email');
      expect(res.body.data[0]).not.toHaveProperty('passwordHash');
    });
  });

  describe('Solicitações (/requests, anexo S3, paginação cursor-based e delegação)', () => {
    it('POST /requests deve criar solicitação com anexo enviado ao S3 (201) e validar payload inválido (400)', async (): Promise<void> => {
      const badRes = await request(app)
        .post('/requests')
        .set('Cookie', authCookie)
        .send({ title: 'AB', description: 'curta', type: 'invalido' });
      expect(badRes.status).toBe(400);
      expect(badRes.body.error.code).toBe(ERROR_CODES.VALIDATION_ERROR);

      const attachmentKey = `e2e/anexo-${uniqueSuffix}.txt`;
      const s3ObjectUrl = `${env.AWS_ENDPOINT}/${env.S3_BUCKET}/${attachmentKey}`;
      const putRes = await fetch(s3ObjectUrl, {
        method: 'PUT',
        headers: { 'Content-Type': 'text/plain' },
        body: 'conteudo-e2e-anexo',
      });
      expect(putRes.ok).toBe(true);

      const getRes = await fetch(s3ObjectUrl);
      expect(getRes.ok).toBe(true);
      expect(await getRes.text()).toBe('conteudo-e2e-anexo');

      const res = await request(app)
        .post('/requests')
        .set('Cookie', authCookie)
        .send({
          title: 'Corrigir bug no login',
          description: 'O botão de login não responde ao clicar em dispositivos mobile.',
          type: 'bug_fix',
          attachmentS3: attachmentKey,
        });

      expect(res.status).toBe(201);
      expect(res.body.data).toHaveProperty('id');
      expect(res.body.data.status).toBe('pending');
      expect(res.body.data.attachmentS3).toBe(attachmentKey);
      createdRequestId = res.body.data.id;

      // Cria solicitações extras para testar paginação cursor-based
      for (let i = 1; i <= 2; i += 1) {
        const extraRes = await request(app)
          .post('/requests')
          .set('Cookie', authCookie)
          .send({
            title: `Solicitação extra ${i}`,
            description: `Descrição detalhada da solicitação extra ${i} para paginação.`,
            type: 'feature',
          });
        expect(extraRes.status).toBe(201);
      }
    });

    it('GET /requests deve suportar paginação cursor-based e filtros author=me / assignee=me', async (): Promise<void> => {
      const firstPage = await request(app)
        .get('/requests?limit=2')
        .set('Cookie', authCookie);

      expect(firstPage.status).toBe(200);
      expect(firstPage.body.data).toHaveLength(2);
      expect(typeof firstPage.body.nextCursor).toBe('string');

      const secondPage = await request(app)
        .get(`/requests?limit=2&cursor=${firstPage.body.nextCursor}`)
        .set('Cookie', authCookie);

      expect(secondPage.status).toBe(200);
      expect(Array.isArray(secondPage.body.data)).toBe(true);
      expect(secondPage.body.data.length).toBeGreaterThan(0);
      const firstIds = firstPage.body.data.map((item: { id: string }): string => item.id);
      const secondIds = secondPage.body.data.map((item: { id: string }): string => item.id);
      expect(secondIds.some((id: string): boolean => firstIds.includes(id))).toBe(false);

      const authorMeRes = await request(app)
        .get('/requests?author=me')
        .set('Cookie', authCookie);
      expect(authorMeRes.status).toBe(200);
      expect(authorMeRes.body.data.length).toBeGreaterThan(0);
    });

    it('GET /requests/:id deve retornar detalhes com events (200) e 404 para ID inexistente', async (): Promise<void> => {
      const res = await request(app)
        .get(`/requests/${createdRequestId}`)
        .set('Cookie', authCookie);

      expect(res.status).toBe(200);
      expect(res.body.data.id).toBe(createdRequestId);
      expect(Array.isArray(res.body.data.events)).toBe(true);

      const notFoundRes = await request(app)
        .get('/requests/id-inexistente-e2e')
        .set('Cookie', authCookie);
      expect(notFoundRes.status).toBe(404);
      expect(notFoundRes.body.error.code).toBe(ERROR_CODES.NOT_FOUND);
    });

    it('PATCH /requests/:id deve atualizar status/prUrl (200) e rejeitar transição inválida (400)', async (): Promise<void> => {
      const res = await request(app)
        .patch(`/requests/${createdRequestId}`)
        .set('Cookie', authCookie)
        .send({
          status: 'in_progress',
          prUrl: 'https://github.com/joliveira-abaqus/devportal-api/pull/99',
        });

      expect(res.status).toBe(200);
      expect(res.body.data.status).toBe('in_progress');
      expect(res.body.data.prUrl).toBe('https://github.com/joliveira-abaqus/devportal-api/pull/99');

      const invalidRes = await request(app)
        .patch(`/requests/${createdRequestId}`)
        .set('Cookie', authCookie)
        .send({ status: 'pending' });

      expect(invalidRes.status).toBe(400);
      expect(invalidRes.body.error.code).toBe(ERROR_CODES.INVALID_TRANSITION);
    });

    it('PATCH /requests/:id/assign deve delegar (200), rejeitar terceiro (403) e remover delegação (200)', async (): Promise<void> => {
      const assignRes = await request(app)
        .patch(`/requests/${createdRequestId}/assign`)
        .set('Cookie', authCookie)
        .send({ assigneeId: secondUserId });

      expect(assignRes.status).toBe(200);
      expect(assignRes.body.data.assignee.id).toBe(secondUserId);

      // Verifica filtro assignee=me para o segundo usuário
      const assignedToMeRes = await request(app)
        .get('/requests?assignee=me')
        .set('Cookie', secondUserCookie);
      expect(assignedToMeRes.status).toBe(200);
      expect(
        assignedToMeRes.body.data.some((item: { id: string }): boolean => item.id === createdRequestId),
      ).toBe(true);

      // Terceiro usuário não pode delegar
      const forbiddenRes = await request(app)
        .patch(`/requests/${createdRequestId}/assign`)
        .set('Cookie', thirdUserCookie)
        .send({ assigneeId: null });
      expect(forbiddenRes.status).toBe(403);
      expect(forbiddenRes.body.error.code).toBe(ERROR_CODES.FORBIDDEN);

      // Responsável atual pode remover delegação
      const unassignRes = await request(app)
        .patch(`/requests/${createdRequestId}/assign`)
        .set('Cookie', secondUserCookie)
        .send({ assigneeId: null });
      expect(unassignRes.status).toBe(200);
      expect(unassignRes.body.data.assignee).toBeNull();
    });
  });

  describe('Logout e proteção de rotas após logout', () => {
    it('POST /auth/logout deve retornar 200 e rotas protegidas devem retornar 401 sem cookie', async (): Promise<void> => {
      const logoutRes = await request(app).post('/auth/logout');
      expect(logoutRes.status).toBe(200);
      expect(logoutRes.body.data.message).toBe('Logout realizado com sucesso.');

      const protectedRes = await request(app).get('/requests');
      expect(protectedRes.status).toBe(401);
      expect(protectedRes.body.error.code).toBe(ERROR_CODES.UNAUTHORIZED);
    });
  });
});
