import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../../src/app.js';
import { createFakeUserRepository } from '../helpers/fakeUserRepository.js';

const JWT_SECRET = 'segredo-de-teste';
const INTERNAL_TOKEN = 'token-interno-de-teste';
const INSTANCE_ID = 'auth-test';

function buildApp(userRepository = createFakeUserRepository()) {
  return createApp({
    userRepository,
    jwtSecret: JWT_SECRET,
    jwtExpiresIn: '24h',
    internalToken: INTERNAL_TOKEN,
    instanceId: INSTANCE_ID,
  });
}

// Camada HTTP isolada (§12.1: "Vitest + Supertest para camadas HTTP
// isoladas"), com o repositório simulado — sem Postgres real.
describe('POST /api/auth/register', () => {
  let app;

  beforeEach(() => {
    app = buildApp();
  });

  it('201 com {id, username} para um cadastro válido', async () => {
    const res = await request(app).post('/api/auth/register').send({ username: 'alice', password: 'senha-forte-123' });

    expect(res.status).toBe(201);
    expect(res.body).toEqual({ id: expect.any(String), username: 'alice' });
  });

  it('400 para username fora do formato', async () => {
    const res = await request(app).post('/api/auth/register').send({ username: 'A!', password: 'senha-forte-123' });
    expect(res.status).toBe(400);
  });

  it('409 para username já existente', async () => {
    await request(app).post('/api/auth/register').send({ username: 'alice', password: 'senha-forte-123' });
    const res = await request(app).post('/api/auth/register').send({ username: 'alice', password: 'outra-senha-456' });
    expect(res.status).toBe(409);
  });
});

describe('POST /api/auth/login', () => {
  let app;

  beforeEach(async () => {
    app = buildApp();
    await request(app).post('/api/auth/register').send({ username: 'alice', password: 'senha-correta-123' });
  });

  it('200 com {token, user} para credenciais corretas', async () => {
    const res = await request(app).post('/api/auth/login').send({ username: 'alice', password: 'senha-correta-123' });

    expect(res.status).toBe(200);
    expect(res.body.user).toEqual({ id: expect.any(String), username: 'alice' });
    expect(typeof res.body.token).toBe('string');
    expect(res.body.token.split('.')).toHaveLength(3); // formato JWT
  });

  it('401 para senha errada', async () => {
    const res = await request(app).post('/api/auth/login').send({ username: 'alice', password: 'senha-errada' });
    expect(res.status).toBe(401);
  });

  it('401 para usuário inexistente', async () => {
    const res = await request(app).post('/api/auth/login').send({ username: 'ghost', password: 'qualquer-coisa' });
    expect(res.status).toBe(401);
  });
});

describe('fluxo completo: registrar -> logar -> consultar /me', () => {
  it('o token emitido no login autentica a chamada a /me', async () => {
    const app = buildApp();

    await request(app).post('/api/auth/register').send({ username: 'alice', password: 'senha-forte-123' });
    const loginRes = await request(app).post('/api/auth/login').send({ username: 'alice', password: 'senha-forte-123' });
    const { token, user } = loginRes.body;

    const meRes = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${token}`);

    expect(meRes.status).toBe(200);
    expect(meRes.body).toEqual({ id: user.id, username: 'alice', createdAt: expect.any(String) });
  });

  it('401 em /me sem token', async () => {
    const app = buildApp();
    const res = await request(app).get('/api/auth/me');
    expect(res.status).toBe(401);
  });

  it('401 em /me com token inválido', async () => {
    const app = buildApp();
    const res = await request(app).get('/api/auth/me').set('Authorization', 'Bearer token-forjado');
    expect(res.status).toBe(401);
  });
});

describe('PUT /api/auth/me/password', () => {
  it('204 e permite novo login com a senha nova', async () => {
    const app = buildApp();
    await request(app).post('/api/auth/register').send({ username: 'alice', password: 'senha-atual-123' });
    const { token } = (await request(app).post('/api/auth/login').send({ username: 'alice', password: 'senha-atual-123' })).body;

    const changeRes = await request(app)
      .put('/api/auth/me/password')
      .set('Authorization', `Bearer ${token}`)
      .send({ currentPassword: 'senha-atual-123', newPassword: 'senha-nova-456' });
    expect(changeRes.status).toBe(204);

    const newLoginRes = await request(app).post('/api/auth/login').send({ username: 'alice', password: 'senha-nova-456' });
    expect(newLoginRes.status).toBe(200);
  });

  it('401 quando a senha atual informada está errada', async () => {
    const app = buildApp();
    await request(app).post('/api/auth/register').send({ username: 'alice', password: 'senha-atual-123' });
    const { token } = (await request(app).post('/api/auth/login').send({ username: 'alice', password: 'senha-atual-123' })).body;

    const res = await request(app)
      .put('/api/auth/me/password')
      .set('Authorization', `Bearer ${token}`)
      .send({ currentPassword: 'senha-errada', newPassword: 'senha-nova-456' });
    expect(res.status).toBe(401);
  });
});

describe('GET /api/auth/users', () => {
  it('busca por username, limitada e autenticada', async () => {
    const app = buildApp();
    await request(app).post('/api/auth/register').send({ username: 'alice', password: 'senha-forte-123' });
    await request(app).post('/api/auth/register').send({ username: 'bob', password: 'senha-forte-123' });
    const { token } = (await request(app).post('/api/auth/login').send({ username: 'alice', password: 'senha-forte-123' })).body;

    const res = await request(app).get('/api/auth/users?search=ali').set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body).toEqual([{ id: expect.any(String), username: 'alice' }]);
  });

  it('401 sem autenticação', async () => {
    const app = buildApp();
    const res = await request(app).get('/api/auth/users?search=a');
    expect(res.status).toBe(401);
  });
});

describe('GET /api/auth/health', () => {
  it('200 com status e o instanceId configurado, sem exigir autenticação', async () => {
    const app = buildApp();
    const res = await request(app).get('/api/auth/health');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok', instanceId: INSTANCE_ID });
  });
});

// §12.2: "endpoint interno recusando requisição sem X-Internal-Token".
describe('POST /internal/users/batch', () => {
  let app;
  let aliceId;

  beforeEach(async () => {
    app = buildApp();
    const res = await request(app).post('/api/auth/register').send({ username: 'alice', password: 'senha-forte-123' });
    aliceId = res.body.id;
  });

  it('401 quando o header X-Internal-Token está ausente', async () => {
    const res = await request(app).post('/internal/users/batch').send({ ids: [aliceId] });
    expect(res.status).toBe(401);
  });

  it('401 quando o X-Internal-Token está incorreto', async () => {
    const res = await request(app)
      .post('/internal/users/batch')
      .set('X-Internal-Token', 'token-errado')
      .send({ ids: [aliceId] });
    expect(res.status).toBe(401);
  });

  it('200 com a lista resolvida quando o X-Internal-Token é o correto', async () => {
    const res = await request(app)
      .post('/internal/users/batch')
      .set('X-Internal-Token', INTERNAL_TOKEN)
      .send({ ids: [aliceId] });

    expect(res.status).toBe(200);
    expect(res.body).toEqual([{ id: aliceId, username: 'alice' }]);
  });

  it('não é roteado sob /api/auth (fora do prefixo público, §4.1)', async () => {
    const res = await request(app)
      .post('/api/auth/internal/users/batch')
      .set('X-Internal-Token', INTERNAL_TOKEN)
      .send({ ids: [aliceId] });
    expect(res.status).toBe(404);
  });
});
