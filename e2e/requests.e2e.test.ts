import request from 'supertest';
import app from '../src/app';
import prisma from '../src/config/database';
import redis from '../src/config/redis';

const TEST_USER = {
  email: 'dev@devportal.local',
  password: 'DevPortal123!',
};

const SECOND_USER = {
  email: 'e2e-second@devportal.local',
  name: 'E2E Second User',
  password: 'SecondUser123!',
};

describe('E2E: Fluxo completo de solicitações', () => {
  let authCookie: string;
  let createdRequestId: string;

  afterAll(async () => {
    // Limpa dados criados pelo teste
    await prisma.requestEvent.deleteMany({
      where: { request: { title: { startsWith: 'E2E:' } } },
    });
    await prisma.request.deleteMany({
      where: { title: { startsWith: 'E2E:' } },
    });
    await prisma.user.deleteMany({
      where: { email: SECOND_USER.email },
    });

    await redis.quit();
    await prisma.$disconnect();
  });

  it('deve verificar que o health check está funcionando', async () => {
    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
    expect(res.body.data.api).toBe('ok');
  });

  it('deve fazer login com o usuário de teste', async () => {
    const res = await request(app).post('/auth/login').send(TEST_USER);

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveProperty('id');
    expect(res.body.data.email).toBe(TEST_USER.email);

    const cookies = res.headers['set-cookie'];
    expect(cookies).toBeDefined();
    authCookie = Array.isArray(cookies) ? cookies[0] : cookies;
  });

  it('deve criar uma nova solicitação', async () => {
    const res = await request(app).post('/requests').set('Cookie', authCookie).send({
      title: 'E2E: Corrigir bug no login',
      description: 'O botão de login não responde ao clicar em dispositivos mobile.',
      type: 'bug_fix',
    });

    expect(res.status).toBe(201);
    expect(res.body.data).toHaveProperty('id');
    expect(res.body.data.status).toBe('pending');
    createdRequestId = res.body.data.id;
  });

  it('deve listar solicitações', async () => {
    const res = await request(app).get('/requests').set('Cookie', authCookie);

    expect(res.status).toBe(200);
    expect(res.body.data).toBeInstanceOf(Array);
    expect(res.body.data.length).toBeGreaterThan(0);
  });

  it('deve obter detalhes de uma solicitação', async () => {
    const res = await request(app).get(`/requests/${createdRequestId}`).set('Cookie', authCookie);

    expect(res.status).toBe(200);
    expect(res.body.data.id).toBe(createdRequestId);
    expect(res.body.data).toHaveProperty('events');
  });

  it('deve atualizar o status de uma solicitação', async () => {
    const res = await request(app)
      .patch(`/requests/${createdRequestId}`)
      .set('Cookie', authCookie)
      .send({ status: 'in_progress' });

    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('in_progress');
  });

  it('deve rejeitar transição de status inválida', async () => {
    const res = await request(app)
      .patch(`/requests/${createdRequestId}`)
      .set('Cookie', authCookie)
      .send({ status: 'pending' });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_TRANSITION');
  });

  it('deve fazer logout', async () => {
    const res = await request(app).post('/auth/logout');
    expect(res.status).toBe(200);
  });

  it('deve rejeitar acesso sem autenticação após logout', async () => {
    const res = await request(app).get('/requests');
    expect(res.status).toBe(401);
  });

  // =========================================================================
  // 1. Validação de erros na criação de solicitações
  // =========================================================================
  describe('Validações de criação', () => {
    beforeAll(async () => {
      const res = await request(app).post('/auth/login').send(TEST_USER);
      const cookies = res.headers['set-cookie'];
      authCookie = Array.isArray(cookies) ? cookies[0] : cookies;
    });

    it('deve rejeitar criação sem título', async () => {
      const res = await request(app).post('/requests').set('Cookie', authCookie).send({
        description: 'Descrição válida com pelo menos dez caracteres.',
        type: 'bug_fix',
      });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    });

    it('deve rejeitar criação sem descrição', async () => {
      const res = await request(app).post('/requests').set('Cookie', authCookie).send({
        title: 'E2E: Título válido',
        type: 'bug_fix',
      });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    });

    it('deve rejeitar criação com tipo inválido', async () => {
      const res = await request(app).post('/requests').set('Cookie', authCookie).send({
        title: 'E2E: Título válido',
        description: 'Descrição válida com pelo menos dez caracteres.',
        type: 'tipo_invalido',
      });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    });

    it('deve rejeitar criação com corpo vazio', async () => {
      const res = await request(app).post('/requests').set('Cookie', authCookie).send({});

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    });

    it('deve rejeitar título com menos de 3 caracteres', async () => {
      const res = await request(app).post('/requests').set('Cookie', authCookie).send({
        title: 'AB',
        description: 'Descrição válida com pelo menos dez caracteres.',
        type: 'bug_fix',
      });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    });

    it('deve rejeitar descrição com menos de 10 caracteres', async () => {
      const res = await request(app).post('/requests').set('Cookie', authCookie).send({
        title: 'E2E: Título válido',
        description: 'Curta',
        type: 'bug_fix',
      });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    });
  });

  // =========================================================================
  // 2. Cobertura completa da máquina de estados
  // =========================================================================
  describe('Máquina de estados completa', () => {
    let stateMachineRequestId: string;

    beforeAll(async () => {
      const res = await request(app).post('/auth/login').send(TEST_USER);
      const cookies = res.headers['set-cookie'];
      authCookie = Array.isArray(cookies) ? cookies[0] : cookies;
    });

    it('deve percorrer o fluxo completo: pending → in_progress → review → done', async () => {
      // Cria solicitação (status inicial: pending)
      const createRes = await request(app).post('/requests').set('Cookie', authCookie).send({
        title: 'E2E: Fluxo completo de estados',
        description: 'Testar todas as transições válidas da máquina de estados.',
        type: 'feature',
      });

      expect(createRes.status).toBe(201);
      stateMachineRequestId = createRes.body.data.id;
      expect(createRes.body.data.status).toBe('pending');

      // pending → in_progress
      const toInProgress = await request(app)
        .patch(`/requests/${stateMachineRequestId}`)
        .set('Cookie', authCookie)
        .send({ status: 'in_progress' });

      expect(toInProgress.status).toBe(200);
      expect(toInProgress.body.data.status).toBe('in_progress');

      // in_progress → review
      const toReview = await request(app)
        .patch(`/requests/${stateMachineRequestId}`)
        .set('Cookie', authCookie)
        .send({ status: 'review' });

      expect(toReview.status).toBe(200);
      expect(toReview.body.data.status).toBe('review');

      // review → done
      const toDone = await request(app)
        .patch(`/requests/${stateMachineRequestId}`)
        .set('Cookie', authCookie)
        .send({ status: 'done' });

      expect(toDone.status).toBe(200);
      expect(toDone.body.data.status).toBe('done');
    });

    it('deve rejeitar transição pending → done (inválida)', async () => {
      const createRes = await request(app).post('/requests').set('Cookie', authCookie).send({
        title: 'E2E: Transição inválida pending → done',
        description: 'Tentativa de pular etapas na máquina de estados.',
        type: 'bug_fix',
      });

      expect(createRes.status).toBe(201);
      const id = createRes.body.data.id;

      const res = await request(app)
        .patch(`/requests/${id}`)
        .set('Cookie', authCookie)
        .send({ status: 'done' });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('INVALID_TRANSITION');
    });

    it('deve rejeitar transição pending → review (inválida)', async () => {
      const createRes = await request(app).post('/requests').set('Cookie', authCookie).send({
        title: 'E2E: Transição inválida pending → review',
        description: 'Tentativa de pular etapas na máquina de estados.',
        type: 'bug_fix',
      });

      expect(createRes.status).toBe(201);
      const id = createRes.body.data.id;

      const res = await request(app)
        .patch(`/requests/${id}`)
        .set('Cookie', authCookie)
        .send({ status: 'review' });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('INVALID_TRANSITION');
    });

    it('deve permitir transição pending → failed', async () => {
      const createRes = await request(app).post('/requests').set('Cookie', authCookie).send({
        title: 'E2E: Transição pending → failed',
        description: 'Testar transição válida de pending para failed.',
        type: 'bug_fix',
      });

      expect(createRes.status).toBe(201);
      const id = createRes.body.data.id;

      const res = await request(app)
        .patch(`/requests/${id}`)
        .set('Cookie', authCookie)
        .send({ status: 'failed' });

      expect(res.status).toBe(200);
      expect(res.body.data.status).toBe('failed');
    });

    it('deve permitir transição in_progress → failed', async () => {
      const createRes = await request(app).post('/requests').set('Cookie', authCookie).send({
        title: 'E2E: Transição in_progress → failed',
        description: 'Testar transição válida de in_progress para failed.',
        type: 'feature',
      });

      expect(createRes.status).toBe(201);
      const id = createRes.body.data.id;

      // pending → in_progress
      await request(app)
        .patch(`/requests/${id}`)
        .set('Cookie', authCookie)
        .send({ status: 'in_progress' });

      // in_progress → failed
      const res = await request(app)
        .patch(`/requests/${id}`)
        .set('Cookie', authCookie)
        .send({ status: 'failed' });

      expect(res.status).toBe(200);
      expect(res.body.data.status).toBe('failed');
    });

    it('deve permitir transição review → failed', async () => {
      const createRes = await request(app).post('/requests').set('Cookie', authCookie).send({
        title: 'E2E: Transição review → failed',
        description: 'Testar transição válida de review para failed.',
        type: 'migration',
      });

      expect(createRes.status).toBe(201);
      const id = createRes.body.data.id;

      // pending → in_progress → review
      await request(app)
        .patch(`/requests/${id}`)
        .set('Cookie', authCookie)
        .send({ status: 'in_progress' });

      await request(app)
        .patch(`/requests/${id}`)
        .set('Cookie', authCookie)
        .send({ status: 'review' });

      // review → failed
      const res = await request(app)
        .patch(`/requests/${id}`)
        .set('Cookie', authCookie)
        .send({ status: 'failed' });

      expect(res.status).toBe(200);
      expect(res.body.data.status).toBe('failed');
    });

    it('deve rejeitar transição done → pending (estado terminal)', async () => {
      // Usa a solicitação que já está em done do teste anterior do fluxo completo
      const res = await request(app)
        .patch(`/requests/${stateMachineRequestId}`)
        .set('Cookie', authCookie)
        .send({ status: 'pending' });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('INVALID_TRANSITION');
    });

    it('deve rejeitar transição done → in_progress (estado terminal)', async () => {
      const res = await request(app)
        .patch(`/requests/${stateMachineRequestId}`)
        .set('Cookie', authCookie)
        .send({ status: 'in_progress' });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('INVALID_TRANSITION');
    });

    it('deve rejeitar transição failed → pending (estado terminal)', async () => {
      // Cria e leva para failed
      const createRes = await request(app).post('/requests').set('Cookie', authCookie).send({
        title: 'E2E: Estado terminal failed',
        description: 'Testar que failed é estado terminal.',
        type: 'bug_fix',
      });

      const id = createRes.body.data.id;

      await request(app)
        .patch(`/requests/${id}`)
        .set('Cookie', authCookie)
        .send({ status: 'failed' });

      const res = await request(app)
        .patch(`/requests/${id}`)
        .set('Cookie', authCookie)
        .send({ status: 'pending' });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('INVALID_TRANSITION');
    });

    it('deve rejeitar transição in_progress → pending (volta inválida)', async () => {
      const createRes = await request(app).post('/requests').set('Cookie', authCookie).send({
        title: 'E2E: Volta inválida in_progress → pending',
        description: 'Testar que não é possível voltar ao estado anterior.',
        type: 'feature',
      });

      const id = createRes.body.data.id;

      await request(app)
        .patch(`/requests/${id}`)
        .set('Cookie', authCookie)
        .send({ status: 'in_progress' });

      const res = await request(app)
        .patch(`/requests/${id}`)
        .set('Cookie', authCookie)
        .send({ status: 'pending' });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('INVALID_TRANSITION');
    });

    it('deve rejeitar transição in_progress → done (pula review)', async () => {
      const createRes = await request(app).post('/requests').set('Cookie', authCookie).send({
        title: 'E2E: Pula review in_progress → done',
        description: 'Testar que não é possível pular a etapa de review.',
        type: 'feature',
      });

      const id = createRes.body.data.id;

      await request(app)
        .patch(`/requests/${id}`)
        .set('Cookie', authCookie)
        .send({ status: 'in_progress' });

      const res = await request(app)
        .patch(`/requests/${id}`)
        .set('Cookie', authCookie)
        .send({ status: 'done' });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('INVALID_TRANSITION');
    });
  });

  // =========================================================================
  // 3. Edge cases de autenticação
  // =========================================================================
  describe('Autenticação e autorização', () => {
    it('deve rejeitar login com senha errada', async () => {
      const res = await request(app)
        .post('/auth/login')
        .send({ email: TEST_USER.email, password: 'SenhaErrada123!' });

      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('INVALID_CREDENTIALS');
    });

    it('deve rejeitar login com email inexistente', async () => {
      const res = await request(app)
        .post('/auth/login')
        .send({ email: 'naoexiste@devportal.local', password: 'Qualquer123!' });

      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('INVALID_CREDENTIALS');
    });

    it('deve rejeitar login com campos ausentes', async () => {
      const res = await request(app).post('/auth/login').send({});

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    });

    it('deve rejeitar login sem email', async () => {
      const res = await request(app).post('/auth/login').send({ password: 'DevPortal123!' });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    });

    it('deve rejeitar login sem senha', async () => {
      const res = await request(app).post('/auth/login').send({ email: TEST_USER.email });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    });

    it('deve rejeitar login com email inválido', async () => {
      const res = await request(app)
        .post('/auth/login')
        .send({ email: 'email-invalido', password: 'DevPortal123!' });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    });

    it('deve rejeitar POST /requests sem autenticação', async () => {
      const res = await request(app).post('/requests').send({
        title: 'E2E: Sem auth',
        description: 'Tentativa de criar solicitação sem autenticação.',
        type: 'bug_fix',
      });

      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('UNAUTHORIZED');
    });

    it('deve rejeitar PATCH /requests/:id sem autenticação', async () => {
      const res = await request(app)
        .patch(`/requests/${createdRequestId}`)
        .send({ status: 'in_progress' });

      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('UNAUTHORIZED');
    });

    it('deve rejeitar GET /requests sem autenticação', async () => {
      const res = await request(app).get('/requests');

      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('UNAUTHORIZED');
    });

    it('deve rejeitar GET /requests/:id sem autenticação', async () => {
      const res = await request(app).get(`/requests/${createdRequestId}`);

      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('UNAUTHORIZED');
    });
  });

  // =========================================================================
  // 4. Autorização / isolamento de dados
  // =========================================================================
  describe('Isolamento de dados entre usuários', () => {
    let secondUserCookie: string;
    let firstUserRequestId: string;

    beforeAll(async () => {
      // Loga com o primeiro usuário e cria uma solicitação
      const loginRes = await request(app).post('/auth/login').send(TEST_USER);
      const cookies = loginRes.headers['set-cookie'];
      authCookie = Array.isArray(cookies) ? cookies[0] : cookies;

      const createRes = await request(app).post('/requests').set('Cookie', authCookie).send({
        title: 'E2E: Solicitação do primeiro usuário',
        description: 'Solicitação criada pelo primeiro usuário para teste de isolamento.',
        type: 'bug_fix',
      });

      firstUserRequestId = createRes.body.data.id;

      // Registra e loga com o segundo usuário
      const registerRes = await request(app).post('/auth/register').send(SECOND_USER);

      const registerCookies = registerRes.headers['set-cookie'];
      secondUserCookie = Array.isArray(registerCookies) ? registerCookies[0] : registerCookies;
    });

    it('segundo usuário consegue acessar solicitação do primeiro (sem isolamento por owner)', async () => {
      const res = await request(app)
        .get(`/requests/${firstUserRequestId}`)
        .set('Cookie', secondUserCookie);

      // A API não implementa isolamento por owner — qualquer usuário autenticado pode ver
      expect(res.status).toBe(200);
      expect(res.body.data.id).toBe(firstUserRequestId);
    });

    it('segundo usuário consegue atualizar solicitação do primeiro (sem isolamento por owner)', async () => {
      const res = await request(app)
        .patch(`/requests/${firstUserRequestId}`)
        .set('Cookie', secondUserCookie)
        .send({ status: 'in_progress' });

      // A API não implementa isolamento por owner — qualquer usuário autenticado pode atualizar
      expect(res.status).toBe(200);
      expect(res.body.data.status).toBe('in_progress');
    });
  });

  // =========================================================================
  // 5. DELETE /requests/:id (endpoint não existe)
  // =========================================================================
  describe('Endpoint DELETE /requests/:id', () => {
    beforeAll(async () => {
      const res = await request(app).post('/auth/login').send(TEST_USER);
      const cookies = res.headers['set-cookie'];
      authCookie = Array.isArray(cookies) ? cookies[0] : cookies;
    });

    it('deve retornar 404 para DELETE /requests/:id (endpoint inexistente)', async () => {
      const res = await request(app)
        .delete(`/requests/${createdRequestId}`)
        .set('Cookie', authCookie);

      expect(res.status).toBe(404);
    });
  });

  // =========================================================================
  // 6. Edge cases em GET /requests/:id
  // =========================================================================
  describe('Edge cases em GET /requests/:id', () => {
    beforeAll(async () => {
      const res = await request(app).post('/auth/login').send(TEST_USER);
      const cookies = res.headers['set-cookie'];
      authCookie = Array.isArray(cookies) ? cookies[0] : cookies;
    });

    it('deve retornar 404 para ID inexistente (UUID válido)', async () => {
      const fakeUuid = '00000000-0000-0000-0000-000000000000';
      const res = await request(app).get(`/requests/${fakeUuid}`).set('Cookie', authCookie);

      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('NOT_FOUND');
    });

    it('deve retornar erro para ID malformado', async () => {
      const res = await request(app).get('/requests/id-invalido-123').set('Cookie', authCookie);

      // Prisma rejeita IDs que não são UUID válidos
      expect([400, 404, 500]).toContain(res.status);
    });

    it('deve retornar 404 ao tentar atualizar solicitação inexistente', async () => {
      const fakeUuid = '00000000-0000-0000-0000-000000000000';
      const res = await request(app)
        .patch(`/requests/${fakeUuid}`)
        .set('Cookie', authCookie)
        .send({ status: 'in_progress' });

      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('NOT_FOUND');
    });
  });

  // =========================================================================
  // 7. Outros tipos de solicitação
  // =========================================================================
  describe('Outros tipos de solicitação', () => {
    beforeAll(async () => {
      const res = await request(app).post('/auth/login').send(TEST_USER);
      const cookies = res.headers['set-cookie'];
      authCookie = Array.isArray(cookies) ? cookies[0] : cookies;
    });

    it('deve criar solicitação do tipo feature', async () => {
      const res = await request(app).post('/requests').set('Cookie', authCookie).send({
        title: 'E2E: Nova funcionalidade de dashboard',
        description: 'Implementar painel de métricas com gráficos interativos.',
        type: 'feature',
      });

      expect(res.status).toBe(201);
      expect(res.body.data.type).toBe('feature');
      expect(res.body.data.status).toBe('pending');
    });

    it('deve criar solicitação do tipo migration', async () => {
      const res = await request(app).post('/requests').set('Cookie', authCookie).send({
        title: 'E2E: Migração de banco de dados',
        description: 'Migrar tabelas legadas para o novo esquema com suporte a JSONB.',
        type: 'migration',
      });

      expect(res.status).toBe(201);
      expect(res.body.data.type).toBe('migration');
      expect(res.body.data.status).toBe('pending');
    });
  });

  // =========================================================================
  // 8. Atualização com prUrl
  // =========================================================================
  describe('Atualização com PR URL', () => {
    let prTestRequestId: string;

    beforeAll(async () => {
      const loginRes = await request(app).post('/auth/login').send(TEST_USER);
      const cookies = loginRes.headers['set-cookie'];
      authCookie = Array.isArray(cookies) ? cookies[0] : cookies;

      const createRes = await request(app).post('/requests').set('Cookie', authCookie).send({
        title: 'E2E: Teste de vinculação de PR',
        description: 'Testar vinculação de Pull Request à solicitação.',
        type: 'bug_fix',
      });

      prTestRequestId = createRes.body.data.id;
    });

    it('deve vincular PR URL válida à solicitação', async () => {
      const res = await request(app)
        .patch(`/requests/${prTestRequestId}`)
        .set('Cookie', authCookie)
        .send({ prUrl: 'https://github.com/org/repo/pull/1' });

      expect(res.status).toBe(200);
      expect(res.body.data.prUrl).toBe('https://github.com/org/repo/pull/1');
    });

    it('deve rejeitar PR URL inválida', async () => {
      const res = await request(app)
        .patch(`/requests/${prTestRequestId}`)
        .set('Cookie', authCookie)
        .send({ prUrl: 'nao-e-uma-url' });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    });
  });
});
