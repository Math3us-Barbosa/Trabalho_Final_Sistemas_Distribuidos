import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { createApp } from '../../src/app.js';
import { createConversationService } from '../../src/services/conversationService.js';
import { createMessageService } from '../../src/services/messageService.js';
import { createFakeConversationRepository } from '../helpers/fakeConversationRepository.js';
import { createFakeMessageRepository } from '../helpers/fakeMessageRepository.js';

const JWT_SECRET = 'segredo-de-teste';
const INSTANCE_ID = 'chat-test';

const ALICE = { id: 'user-alice', username: 'alice' };
const BOB = { id: 'user-bob', username: 'bob' };
const CAROL = { id: 'user-carol', username: 'carol' };

function tokenFor(user) {
  return jwt.sign({ username: user.username }, JWT_SECRET, { subject: user.id, expiresIn: '24h', algorithm: 'HS256' });
}

function fakeAuthInternalClient(users) {
  const byId = Object.fromEntries(users.map((u) => [u.id, u]));
  return { async batchUsers(ids) { return ids.map((id) => byId[id]).filter(Boolean); } };
}

function buildApp({ conversationRepository, messageRepository, authInternalClient, mongoStatusFn, redisStatusFn } = {}) {
  const conversationService = createConversationService({
    conversationRepository: conversationRepository ?? createFakeConversationRepository(),
    authInternalClient: authInternalClient ?? fakeAuthInternalClient([BOB, CAROL]),
    // realtimeNotifier fica no default no-op: estes testes são só da
    // camada HTTP, sem Socket.IO.
  });
  const messageService = createMessageService({ messageRepository: messageRepository ?? createFakeMessageRepository() });

  return createApp({
    conversationService,
    messageService,
    jwtSecret: JWT_SECRET,
    mongoStatusFn: mongoStatusFn ?? (async () => 'connected'),
    redisStatusFn: redisStatusFn ?? (async () => 'connected'),
    instanceId: INSTANCE_ID,
  });
}

describe('GET /api/chat/health', () => {
  it('200 com status, instanceId, mongo e redis, sem exigir autenticação', async () => {
    const app = buildApp({});
    const res = await request(app).get('/api/chat/health');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok', instanceId: INSTANCE_ID, mongo: 'connected', redis: 'connected' });
  });
});

describe('autenticação JWT nas rotas de /api/chat', () => {
  it('401 sem Authorization', async () => {
    const app = buildApp({});
    const res = await request(app).get('/api/chat/conversations');
    expect(res.status).toBe(401);
  });

  it('401 com token inválido', async () => {
    const app = buildApp({});
    const res = await request(app).get('/api/chat/conversations').set('Authorization', 'Bearer token-forjado');
    expect(res.status).toBe(401);
  });
});

describe('POST /api/chat/conversations/private', () => {
  it('201 na primeira criação, 200 ao repetir (idempotência via pairKey, §6.4)', async () => {
    const app = buildApp({});
    const token = tokenFor(ALICE);

    const first = await request(app)
      .post('/api/chat/conversations/private')
      .set('Authorization', `Bearer ${token}`)
      .send({ userId: BOB.id });
    expect(first.status).toBe(201);
    expect(first.body.conversation.pairKey).toBeUndefined(); // detalhe interno, não exposto

    const second = await request(app)
      .post('/api/chat/conversations/private')
      .set('Authorization', `Bearer ${token}`)
      .send({ userId: BOB.id });
    expect(second.status).toBe(200);
    expect(second.body.conversation.id).toBe(first.body.conversation.id);
  });

  it('400 para userId inexistente', async () => {
    const app = buildApp({ authInternalClient: fakeAuthInternalClient([]) });
    const res = await request(app)
      .post('/api/chat/conversations/private')
      .set('Authorization', `Bearer ${tokenFor(ALICE)}`)
      .send({ userId: 'id-inexistente' });
    expect(res.status).toBe(400);
  });
});

describe('POST /api/chat/conversations/group', () => {
  it('201 com nome e >= 3 membros no total', async () => {
    const app = buildApp({});
    const res = await request(app)
      .post('/api/chat/conversations/group')
      .set('Authorization', `Bearer ${tokenFor(ALICE)}`)
      .send({ name: 'Projeto SD', memberIds: [BOB.id, CAROL.id] });

    expect(res.status).toBe(201);
    expect(res.body.conversation.type).toBe('group');
    expect(res.body.conversation.members).toHaveLength(3);
  });

  it('400 sem nome', async () => {
    const app = buildApp({});
    const res = await request(app)
      .post('/api/chat/conversations/group')
      .set('Authorization', `Bearer ${tokenFor(ALICE)}`)
      .send({ name: '', memberIds: [BOB.id, CAROL.id] });
    expect(res.status).toBe(400);
  });

  it('400 com menos de 3 membros no total', async () => {
    const app = buildApp({});
    const res = await request(app)
      .post('/api/chat/conversations/group')
      .set('Authorization', `Bearer ${tokenFor(ALICE)}`)
      .send({ name: 'Grupo pequeno', memberIds: [BOB.id] });
    expect(res.status).toBe(400);
  });
});

describe('GET /api/chat/conversations', () => {
  it('lista só as conversas de que o usuário autenticado é membro', async () => {
    const conversationRepository = createFakeConversationRepository();
    const authInternalClient = fakeAuthInternalClient([BOB, CAROL]);
    const app = buildApp({ conversationRepository, authInternalClient });

    await request(app).post('/api/chat/conversations/private').set('Authorization', `Bearer ${tokenFor(ALICE)}`).send({ userId: BOB.id });
    await request(app).post('/api/chat/conversations/private').set('Authorization', `Bearer ${tokenFor(BOB)}`).send({ userId: CAROL.id });

    const resAlice = await request(app).get('/api/chat/conversations').set('Authorization', `Bearer ${tokenFor(ALICE)}`);
    expect(resAlice.body).toHaveLength(1);

    const resBob = await request(app).get('/api/chat/conversations').set('Authorization', `Bearer ${tokenFor(BOB)}`);
    expect(resBob.body).toHaveLength(2);
  });
});

describe('GET /api/chat/conversations/:id/messages', () => {
  let conversationRepository;
  let conversationId;

  beforeEach(() => {
    conversationRepository = createFakeConversationRepository();
  });

  async function createPrivateConversation(app) {
    const res = await request(app)
      .post('/api/chat/conversations/private')
      .set('Authorization', `Bearer ${tokenFor(ALICE)}`)
      .send({ userId: BOB.id });
    return res.body.conversation.id;
  }

  it('200 com o histórico para um membro da conversa', async () => {
    const app = buildApp({ conversationRepository });
    conversationId = await createPrivateConversation(app);

    const res = await request(app)
      .get(`/api/chat/conversations/${conversationId}/messages`)
      .set('Authorization', `Bearer ${tokenFor(ALICE)}`);

    expect(res.status).toBe(200);
    expect(res.body).toEqual([]); // nenhuma mensagem enviada nesta fase (REST apenas)
  });

  it('403 para quem não é membro da conversa', async () => {
    const app = buildApp({ conversationRepository });
    conversationId = await createPrivateConversation(app);

    const res = await request(app)
      .get(`/api/chat/conversations/${conversationId}/messages`)
      .set('Authorization', `Bearer ${tokenFor(CAROL)}`);

    expect(res.status).toBe(403);
  });

  it('404 para uma conversa inexistente', async () => {
    const app = buildApp({ conversationRepository });

    const res = await request(app)
      .get('/api/chat/conversations/conv-inexistente/messages')
      .set('Authorization', `Bearer ${tokenFor(ALICE)}`);

    expect(res.status).toBe(404);
  });

  it('400 para limit acima de 100', async () => {
    const app = buildApp({ conversationRepository });
    conversationId = await createPrivateConversation(app);

    const res = await request(app)
      .get(`/api/chat/conversations/${conversationId}/messages?limit=200`)
      .set('Authorization', `Bearer ${tokenFor(ALICE)}`);

    expect(res.status).toBe(400);
  });
});
