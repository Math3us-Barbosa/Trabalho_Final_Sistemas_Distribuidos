#!/usr/bin/env node
// Smoke test manual de ponta a ponta: loga dois usuários, conecta os
// dois via WebSocket, cria uma conversa e troca uma mensagem — prova
// de vida do fluxo "login -> enviar -> receber", agora através do
// gateway (AD-03: único origin) e multi-instância (AD-07).
//
// Requer o Compose completo de pé (`docker compose up -d`). AUTH_URL e
// CHAT_URL são o mesmo origin (o gateway) desde que ele existe — os
// nomes continuam separados só para quem quiser apontar direto a um
// serviço específico durante depuração.
//
// Uso:
//   node scripts/smoke.js
//   AUTH_URL=http://localhost CHAT_URL=http://localhost node scripts/smoke.js

import { io as ioClient } from 'socket.io-client';

const AUTH_URL = process.env.AUTH_URL ?? 'http://localhost';
const CHAT_URL = process.env.CHAT_URL ?? 'http://localhost';
const TIMEOUT_MS = 10_000;

const runId = Date.now().toString(36);
const PASSWORD = 'senha-forte-123';

function log(step, detail = '') {
  console.log(`[smoke] ${step}${detail ? ' — ' + detail : ''}`);
}

async function registerAndLogin(username) {
  const registerRes = await fetch(`${AUTH_URL}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password: PASSWORD }),
  });
  if (!registerRes.ok && registerRes.status !== 409) {
    throw new Error(`register ${username} falhou: HTTP ${registerRes.status} ${await registerRes.text()}`);
  }

  const loginRes = await fetch(`${AUTH_URL}/api/auth/login`, {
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
  const res = await fetch(`${CHAT_URL}/api/chat/conversations/private`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ userId: otherUserId }),
  });
  if (!res.ok) {
    throw new Error(`criação da conversa falhou: HTTP ${res.status} ${await res.text()}`);
  }
  const { conversation } = await res.json();
  return conversation;
}

function connectSocket(token, label) {
  return new Promise((resolve, reject) => {
    const socket = ioClient(CHAT_URL, {
      auth: { token },
      transports: ['websocket'],
      timeout: TIMEOUT_MS,
    });

    const timer = setTimeout(() => {
      socket.disconnect();
      reject(new Error(`[${label}] timeout esperando o evento "session"`));
    }, TIMEOUT_MS);

    socket.on('connect_error', (err) => {
      clearTimeout(timer);
      reject(new Error(`[${label}] connect_error: ${err.message}`));
    });

    socket.once('session', ({ userId, instanceId }) => {
      clearTimeout(timer);
      log(`${label} conectado`, `userId=${userId} instanceId=${instanceId}`);
      resolve(socket);
    });
  });
}

function waitForMessage(socket, label) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`[${label}] timeout esperando "message:new"`));
    }, TIMEOUT_MS);

    socket.once('message:new', (message) => {
      clearTimeout(timer);
      resolve(message);
    });
  });
}

function sendMessage(socket, payload) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout esperando o ack de message:send')), TIMEOUT_MS);
    socket.emit('message:send', payload, (ack) => {
      clearTimeout(timer);
      resolve(ack);
    });
  });
}

async function main() {
  log('registrando e logando dois usuários');
  const alice = await registerAndLogin(`smoke_alice_${runId}`);
  const bob = await registerAndLogin(`smoke_bob_${runId}`);
  log('usuários prontos', `alice=${alice.user.id} bob=${bob.user.id}`);

  log('criando conversa privada alice <-> bob (REST)');
  const conversation = await createPrivateConversation(alice.token, bob.user.id);
  log('conversa criada', conversation.id);

  log('conectando os dois via WebSocket (handshake JWT, §6.2)');
  const aliceSocket = await connectSocket(alice.token, 'alice');
  const bobSocket = await connectSocket(bob.token, 'bob');

  // Registra o listener de bob ANTES do envio, para não perder o evento.
  const bobReceivedMessage = waitForMessage(bobSocket, 'bob');

  const clientMsgId = `smoke-${runId}`;
  const content = 'oi, bob! (smoke test)';

  log('alice envia message:send e espera o ack (§6.3)');
  const ack = await sendMessage(aliceSocket, { conversationId: conversation.id, content, clientMsgId });
  if (!ack?.ok) {
    throw new Error(`ack negativo: ${JSON.stringify(ack)}`);
  }
  log('ack recebido', `messageId=${ack.message.id}`);

  log('esperando bob receber message:new');
  const received = await bobReceivedMessage;

  if (received.content !== content || received.clientMsgId !== clientMsgId) {
    throw new Error(`mensagem recebida não corresponde à enviada: ${JSON.stringify(received)}`);
  }
  if (received.senderId !== alice.user.id) {
    throw new Error(`senderId recebido (${received.senderId}) não é o de alice (${alice.user.id})`);
  }

  log('bob recebeu a mensagem correta', `id=${received.id} senderName=${received.senderName}`);

  aliceSocket.disconnect();
  bobSocket.disconnect();

  console.log('\n[smoke] SUCESSO: login -> conectar -> criar conversa -> enviar -> receber, tudo OK.\n');
  process.exit(0);
}

main().catch((err) => {
  console.error('\n[smoke] FALHOU:', err.message, '\n');
  process.exit(1);
});
