import { describe, it, expect, beforeAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { io as ioClient } from 'socket.io-client';

/**
 * Testes de integração da §12.3, contra o Compose COMPLETO (gateway,
 * auth-1/2, chat-1..3, Postgres, Mongo rs0, Redis) — nenhum mock, nenhum
 * fake. Rodam "sob demanda" (§12.5), nunca junto da suíte unitária:
 *
 *   docker compose up -d --build
 *   cd chat-service && npm run test:integration
 *
 * Tudo fala com o gateway (único origin, AD-03) — nunca direto com uma
 * réplica, porque nenhuma delas publica porta própria desde que o
 * gateway existe (§11).
 */

const GATEWAY_URL = process.env.GATEWAY_URL ?? 'http://localhost';
const REPO_ROOT = path.resolve(fileURLToPath(new URL('.', import.meta.url)), '../../../');
const PASSWORD = 'senha-forte-123';
const CONNECT_TIMEOUT_MS = 10_000;

function uniqueUsername(label) {
  return `it_${label}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function authHeader(token) {
  return { Authorization: `Bearer ${token}` };
}

async function registerAndLogin(username) {
  const registerRes = await fetch(`${GATEWAY_URL}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password: PASSWORD }),
  });
  if (!registerRes.ok) {
    throw new Error(`register ${username} falhou: HTTP ${registerRes.status} ${await registerRes.text()}`);
  }

  const loginRes = await fetch(`${GATEWAY_URL}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password: PASSWORD }),
  });
  if (!loginRes.ok) {
    throw new Error(`login ${username} falhou: HTTP ${loginRes.status} ${await loginRes.text()}`);
  }

  const { token, user } = await loginRes.json();
  return { token, user };
}

async function createPrivateConversation(token, otherUserId) {
  const res = await fetch(`${GATEWAY_URL}/api/chat/conversations/private`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader(token) },
    body: JSON.stringify({ userId: otherUserId }),
  });
  return res;
}

function connectSocket(token) {
  return new Promise((resolve, reject) => {
    const socket = ioClient(GATEWAY_URL, {
      auth: { token },
      transports: ['websocket'],
      reconnection: false,
      timeout: CONNECT_TIMEOUT_MS,
    });

    const timer = setTimeout(() => {
      socket.disconnect();
      reject(new Error('timeout esperando o evento "session"'));
    }, CONNECT_TIMEOUT_MS);

    socket.on('connect_error', (err) => {
      clearTimeout(timer);
      reject(err);
    });

    socket.once('session', (session) => {
      clearTimeout(timer);
      resolve({ socket, session });
    });
  });
}

/**
 * Reconecta até cair numa instância diferente de `avoidInstanceId`
 * (§12.3: "o teste reconecta até o instanceId do evento session
 * diferir"). O `least_conn` do gateway já tende a alternar entre as 3
 * réplicas sozinho; o laço é só para não depender de sorte.
 */
async function connectOnDifferentInstance(token, avoidInstanceId, maxAttempts = 15) {
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const connection = await connectSocket(token);
    if (connection.session.instanceId !== avoidInstanceId) {
      return connection;
    }
    connection.socket.disconnect();
  }
  throw new Error(`não foi possível conectar numa instância diferente de ${avoidInstanceId} em ${maxAttempts} tentativas`);
}

function sendMessage(socket, payload, timeoutMs = CONNECT_TIMEOUT_MS) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout esperando o ack de message:send')), timeoutMs);
    socket.emit('message:send', payload, (ack) => {
      clearTimeout(timer);
      resolve(ack);
    });
  });
}

function waitForEvent(socket, event, timeoutMs = CONNECT_TIMEOUT_MS) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timeout esperando o evento "${event}"`)), timeoutMs);
    socket.once(event, (payload) => {
      clearTimeout(timer);
      resolve(payload);
    });
  });
}

function dockerCompose(args) {
  return execFileSync('docker', ['compose', ...args], { cwd: REPO_ROOT, stdio: 'pipe' }).toString();
}

async function waitForContainerHealthy(name, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const status = execFileSync('docker', ['inspect', name, '--format', '{{.State.Health.Status}}'], {
        stdio: 'pipe',
      })
        .toString()
        .trim();
      if (status === 'healthy') return;
    } catch {
      // container ainda subindo; tenta de novo
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  throw new Error(`${name} não ficou "healthy" em ${timeoutMs}ms`);
}

beforeAll(async () => {
  // Confirma que o Compose completo está de pé antes de gastar tempo
  // com os cenários — falha rápido e com uma mensagem clara, em vez de
  // cada teste individual acumular timeouts confusos.
  const psOutput = dockerCompose(['ps', '--format', '{{.Name}} {{.Health}}']);
  const requiredServices = ['gateway', 'auth-1', 'auth-2', 'chat-1', 'chat-2', 'chat-3'];
  for (const service of requiredServices) {
    if (!psOutput.includes(service)) {
      throw new Error(
        `"${service}" não está no ar. Rode "docker compose up -d --build" antes dos testes de integração.`,
      );
    }
  }
}, 15_000);

describe('Integração — fluxo multi-instância (§12.3)', () => {
  it(
    'dois usuários em instâncias diferentes trocam mensagem, e ela aparece no histórico via REST',
    async () => {
      const alice = await registerAndLogin(uniqueUsername('alice'));
      const bob = await registerAndLogin(uniqueUsername('bob'));

      const aliceConn = await connectSocket(alice.token);
      const bobConn = await connectOnDifferentInstance(bob.token, aliceConn.session.instanceId);

      expect(bobConn.session.instanceId).not.toBe(aliceConn.session.instanceId);

      // Criar a conversa dispara a chamada interna chat -> auth (§6.4).
      const convRes = await createPrivateConversation(alice.token, bob.user.id);
      expect(convRes.status).toBe(201);
      const { conversation } = await convRes.json();

      const bobReceivedMessage = waitForEvent(bobConn.socket, 'message:new');
      const clientMsgId = `it-${Date.now()}`;
      const content = `oi de ${aliceConn.session.instanceId} para ${bobConn.session.instanceId}`;

      const ack = await sendMessage(aliceConn.socket, { conversationId: conversation.id, content, clientMsgId });
      expect(ack.ok).toBe(true);

      const received = await bobReceivedMessage;
      expect(received.content).toBe(content);
      expect(received.senderId).toBe(alice.user.id);

      const historyRes = await fetch(`${GATEWAY_URL}/api/chat/conversations/${conversation.id}/messages`, {
        headers: authHeader(alice.token),
      });
      const history = await historyRes.json();
      expect(history.some((m) => m.id === received.id && m.content === content)).toBe(true);

      aliceConn.socket.disconnect();
      bobConn.socket.disconnect();
    },
    20_000,
  );

  it(
    'criação de conversa continua funcionando com auth-1 parado (failover do cliente interno, §4.2/§10.1)',
    async () => {
      const carol = await registerAndLogin(uniqueUsername('carol'));
      const dave = await registerAndLogin(uniqueUsername('dave'));

      dockerCompose(['stop', 'auth-1']);
      try {
        const res = await createPrivateConversation(carol.token, dave.user.id);
        expect(res.status).toBe(201);
        const { conversation } = await res.json();
        expect(conversation.members.map((m) => m.userId)).toEqual(
          expect.arrayContaining([carol.user.id, dave.user.id]),
        );
      } finally {
        dockerCompose(['start', 'auth-1']);
        await waitForContainerHealthy('auth-1');
      }
    },
    60_000,
  );

  describe('casos negativos (§12.3)', () => {
    it('conexão com token inválido é recusada', async () => {
      await expect(connectSocket('token-forjado-invalido')).rejects.toBeDefined();
    });

    it('conexão sem token é recusada', async () => {
      await expect(connectSocket(undefined)).rejects.toBeDefined();
    });

    it('quem não é membro não consegue ler o histórico (403)', async () => {
      const erin = await registerAndLogin(uniqueUsername('erin'));
      const frank = await registerAndLogin(uniqueUsername('frank'));
      const intruder = await registerAndLogin(uniqueUsername('intruder'));

      const convRes = await createPrivateConversation(erin.token, frank.user.id);
      const { conversation } = await convRes.json();

      const res = await fetch(`${GATEWAY_URL}/api/chat/conversations/${conversation.id}/messages`, {
        headers: authHeader(intruder.token),
      });
      expect(res.status).toBe(403);
    });

    it('quem não é membro não consegue enviar mensagem (ack ok:false, sem broadcast)', async () => {
      const grace = await registerAndLogin(uniqueUsername('grace'));
      const heidi = await registerAndLogin(uniqueUsername('heidi'));
      const intruder = await registerAndLogin(uniqueUsername('intruder2'));

      const convRes = await createPrivateConversation(grace.token, heidi.user.id);
      const { conversation } = await convRes.json();

      const graceConn = await connectSocket(grace.token);
      const intruderConn = await connectSocket(intruder.token);

      // Garante que, se por algum bug houvesse broadcast, grace o veria.
      let unexpectedBroadcast = false;
      graceConn.socket.once('message:new', () => {
        unexpectedBroadcast = true;
      });

      const ack = await sendMessage(intruderConn.socket, {
        conversationId: conversation.id,
        content: 'não deveria entrar',
        clientMsgId: `it-intruder-${Date.now()}`,
      });

      expect(ack.ok).toBe(false);

      // pequena espera para garantir que um broadcast indevido, se
      // existisse, já teria chegado.
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(unexpectedBroadcast).toBe(false);

      graceConn.socket.disconnect();
      intruderConn.socket.disconnect();
    });
  });
});
