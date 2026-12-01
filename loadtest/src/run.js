#!/usr/bin/env node
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { io } from 'socket.io-client';
import { parseArgs } from './cli.js';
import { createHttpClient } from './httpClient.js';
import { mapWithConcurrency } from './concurrency.js';
import { createCsvWriter } from './csv.js';

/**
 * Executa as 4 fases do cenário (§12.4) contra o cenário já criado
 * pelo `seed`, gravando métricas em CSV (AD-12). Roda num único
 * processo Node de propósito: envio e recebimento usam o mesmo
 * relógio, então a latência de entrega não sofre de divergência entre
 * relógios de máquinas diferentes.
 */
const DEFAULTS = {
  targetUrl: process.env.TARGET_URL ?? 'http://localhost',
  seed: 'results/seed.json',
  outDir: '',
  concurrency: 30,
  regimeMs: 180_000, // 3 min (§12.4)
  minIntervalMs: 2000,
  maxIntervalMs: 4000,
  groupRatio: 0.8, // 80% grupo, 20% privada (§12.4)
  gracePeriodMs: 4000,
  ackTimeoutMs: 8000,
};

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function nowIso() {
  return new Date().toISOString();
}

async function main() {
  const config = parseArgs(process.argv.slice(2), DEFAULTS);
  const outDir = config.outDir || `results/run-${Date.now()}`;
  mkdirSync(outDir, { recursive: true });

  console.log(`[run] alvo: ${config.targetUrl} | seed: ${config.seed} | saída: ${outDir}`);
  console.log(`[run] regime: ${config.regimeMs}ms | intervalo: ${config.minIntervalMs}-${config.maxIntervalMs}ms | grupo:${Math.round(config.groupRatio * 100)}%`);

  const seed = JSON.parse(readFileSync(config.seed, 'utf8'));
  const http = createHttpClient(config.targetUrl);

  const loginsCsv = createCsvWriter(`${outDir}/logins.csv`, ['username', 'latencyMs', 'ok', 'error']);
  const connectionsCsv = createCsvWriter(`${outDir}/connections.csv`, ['username', 'latencyMs', 'ok', 'instanceId', 'error']);
  const messagesCsv = createCsvWriter(`${outDir}/messages.csv`, [
    'messageId', 'senderUsername', 'conversationId', 'conversationType', 'senderInstanceId',
    'sendAt', 'ackLatencyMs', 'ackOk', 'ackError', 'expectedRecipients',
  ]);
  const deliveriesCsv = createCsvWriter(`${outDir}/deliveries.csv`, [
    'messageId', 'recipientUsername', 'recipientInstanceId', 'deliveryLatencyMs',
  ]);
  const verificationCsv = createCsvWriter(`${outDir}/verification.csv`, [
    'conversationId', 'conversationType', 'expectedCount', 'actualCountInMongo', 'match',
  ]);

  // --- estruturas derivadas do seed ------------------------------------
  const conversationsByUser = new Map(); // userId -> { groups: [...], privates: [...] }
  const conversationTypeById = new Map();
  const conversationMembersById = new Map(); // conversationId -> [userId, ...] — usado na verificação final

  for (const user of seed.users) conversationsByUser.set(user.id, { groups: [], privates: [] });

  for (const group of seed.groups) {
    conversationTypeById.set(group.id, 'group');
    conversationMembersById.set(group.id, group.memberUserIds);
    for (const userId of group.memberUserIds) {
      conversationsByUser.get(userId)?.groups.push({ id: group.id, memberUserIds: group.memberUserIds });
    }
  }
  for (const priv of seed.privateConversations) {
    conversationTypeById.set(priv.id, 'private');
    conversationMembersById.set(priv.id, [priv.userAId, priv.userBId]);
    conversationsByUser.get(priv.userAId)?.privates.push({ id: priv.id, memberUserIds: [priv.userAId, priv.userBId] });
    conversationsByUser.get(priv.userBId)?.privates.push({ id: priv.id, memberUserIds: [priv.userAId, priv.userBId] });
  }

  // --- fase 1: login concorrente (§12.4) --------------------------------
  console.log(`[run] fase 1/4: login concorrente de ${seed.users.length} usuários...`);
  const loginResults = await mapWithConcurrency(seed.users, config.concurrency, async (u) => {
    const start = performance.now();
    const res = await http.login(u.username, seed.password);
    const latencyMs = performance.now() - start;
    loginsCsv.writeRow({ username: u.username, latencyMs: latencyMs.toFixed(1), ok: res.ok, error: res.ok ? '' : JSON.stringify(res.body) });
    if (!res.ok) return null;
    return { id: u.id, username: u.username, token: res.body.token };
  });
  const loggedInUsers = loginResults.filter(Boolean);
  console.log(`[run] login: ${loggedInUsers.length}/${seed.users.length} ok.`);

  // --- fase 2: abertura das conexões WebSocket (§12.4) -------------------
  console.log(`[run] fase 2/4: abrindo ${loggedInUsers.length} conexões WebSocket...`);
  const connectedSockets = new Map(); // userId -> { socket, instanceId, username }
  const pendingMessages = new Map(); // clientMsgId -> { sendPerfTime, expectedRecipients, ... }

  function attachMessageListener(socket, selfUserId, selfInstanceId) {
    socket.on('message:new', (message) => {
      const pending = pendingMessages.get(message.clientMsgId);
      if (!pending) return; // mensagem fora da janela instrumentada (ex.: de uma seed/run anterior)
      if (message.senderId === selfUserId) return; // ignora o eco para o próprio remetente (§12.4: "membros - 1")
      const deliveryLatencyMs = performance.now() - pending.sendPerfTime;
      deliveriesCsv.writeRow({
        messageId: message.clientMsgId,
        recipientUsername: connectedSockets.get(selfUserId)?.username,
        recipientInstanceId: selfInstanceId,
        deliveryLatencyMs: deliveryLatencyMs.toFixed(1),
      });
      pending.delivered += 1;
    });
  }

  await mapWithConcurrency(loggedInUsers, config.concurrency, (user) =>
    new Promise((resolve) => {
      const start = performance.now();
      const socket = io(config.targetUrl, {
        auth: { token: user.token },
        transports: ['websocket'],
        reconnection: false,
        timeout: 10_000,
      });

      const settle = (ok, instanceId, error) => {
        const latencyMs = performance.now() - start;
        connectionsCsv.writeRow({ username: user.username, latencyMs: latencyMs.toFixed(1), ok, instanceId: instanceId ?? '', error: error ?? '' });
        resolve();
      };

      const timer = setTimeout(() => {
        socket.disconnect();
        settle(false, null, 'timeout');
      }, 10_000);

      socket.on('connect_error', (err) => {
        clearTimeout(timer);
        settle(false, null, err.message);
      });

      socket.once('session', ({ instanceId }) => {
        clearTimeout(timer);
        connectedSockets.set(user.id, { socket, instanceId, username: user.username });
        attachMessageListener(socket, user.id, instanceId);
        settle(true, instanceId, null);
      });
    }),
  );
  console.log(`[run] conexões: ${connectedSockets.size}/${loggedInUsers.length} ok.`);

  // --- fase 3: regime de envio (§12.4) ------------------------------------
  const regimeStartedAt = nowIso();
  console.log(`[run] fase 3/4: regime por ${(config.regimeMs / 1000).toFixed(0)}s...`);

  const sentOkByConversation = new Map(); // conversationId -> contagem de envios confirmados nesta run

  function pickConversationTarget(userId) {
    const bucket = conversationsByUser.get(userId);
    if (!bucket) return null;
    const wantGroup = Math.random() < config.groupRatio;
    let pool = wantGroup ? bucket.groups : bucket.privates;
    if (pool.length === 0) pool = wantGroup ? bucket.privates : bucket.groups;
    if (pool.length === 0) return null;
    const chosen = pool[Math.floor(Math.random() * pool.length)];
    return { conversationId: chosen.id, type: conversationTypeById.get(chosen.id), memberUserIds: chosen.memberUserIds };
  }

  async function userLoop(userId, regimeEndAt) {
    while (performance.now() < regimeEndAt) {
      const waitMs = config.minIntervalMs + Math.random() * (config.maxIntervalMs - config.minIntervalMs);
      await delay(waitMs);
      if (performance.now() >= regimeEndAt) break;

      const entry = connectedSockets.get(userId);
      if (!entry) continue;

      const target = pickConversationTarget(userId);
      if (!target) continue;

      // "Esperados" = outros membros CONECTADOS agora — contar membros
      // offline infla artificialmente o denominador da taxa de entrega
      // com algo que o sistema nunca poderia entregar de verdade.
      const expectedRecipients = target.memberUserIds.filter((id) => id !== userId && connectedSockets.has(id)).length;

      const clientMsgId = randomUUID();
      const sendPerfTime = performance.now();
      const sendAt = nowIso();

      pendingMessages.set(clientMsgId, { sendPerfTime, expectedRecipients, delivered: 0 });

      const ack = await Promise.race([
        new Promise((resolve) => entry.socket.emit('message:send', { conversationId: target.conversationId, content: `carga ${clientMsgId}`, clientMsgId }, resolve)),
        delay(config.ackTimeoutMs).then(() => null),
      ]);
      const ackLatencyMs = performance.now() - sendPerfTime;

      messagesCsv.writeRow({
        messageId: clientMsgId,
        senderUsername: entry.username,
        conversationId: target.conversationId,
        conversationType: target.type,
        senderInstanceId: entry.instanceId,
        sendAt,
        ackLatencyMs: ackLatencyMs.toFixed(1),
        ackOk: Boolean(ack?.ok),
        ackError: ack?.ok ? '' : ack?.error ?? 'timeout (sem ack)',
        expectedRecipients,
      });

      if (ack?.ok) {
        sentOkByConversation.set(target.conversationId, (sentOkByConversation.get(target.conversationId) ?? 0) + 1);
      }
    }
  }

  // CPU do próprio processo gerador durante o regime (não de containers —
  // isso é o sampleContainerCpu.js, rodando à parte para não interferir
  // neste event loop). process.cpuUsage() só lê contadores do SO, é
  // rápido o bastante para não distorcer o que está medindo.
  const generatorCpuCsv = createCsvWriter(`${outDir}/generator-cpu.csv`, ['elapsedMs', 'cpuPercent', 'userMs', 'systemMs']);
  const regimeStartPerf = performance.now();
  let lastCpuUsage = process.cpuUsage();
  let lastSampleTime = regimeStartPerf;
  const cpuSampleTimer = setInterval(() => {
    const now = performance.now();
    const usage = process.cpuUsage(lastCpuUsage);
    const wallDeltaMs = now - lastSampleTime;
    const cpuMs = (usage.user + usage.system) / 1000;
    generatorCpuCsv.writeRow({
      elapsedMs: (now - regimeStartPerf).toFixed(0),
      cpuPercent: wallDeltaMs > 0 ? ((cpuMs / wallDeltaMs) * 100).toFixed(1) : '0.0',
      userMs: (usage.user / 1000).toFixed(1),
      systemMs: (usage.system / 1000).toFixed(1),
    });
    lastCpuUsage = process.cpuUsage();
    lastSampleTime = now;
  }, 3000);

  const regimeEndAt = performance.now() + config.regimeMs;
  await Promise.all([...connectedSockets.keys()].map((userId) => userLoop(userId, regimeEndAt)));

  clearInterval(cpuSampleTimer);
  await generatorCpuCsv.close();

  console.log(`[run] regime concluído. Aguardando ${config.gracePeriodMs}ms para entregas em trânsito...`);
  await delay(config.gracePeriodMs);

  // --- fase 4: verificação final (§12.4) ----------------------------------
  console.log(`[run] fase 4/4: conferindo a contagem persistida no Mongo via REST...`);

  async function countMessagesSince(token, conversationId, sinceIso) {
    let count = 0;
    let after = sinceIso;
    for (;;) {
      const res = await http.getMessages(token, conversationId, { after, limit: 100 });
      if (!res.ok) throw new Error(`GET messages falhou: HTTP ${res.status}`);
      const page = res.body;
      count += page.length;
      if (page.length < 100) break;
      after = page[page.length - 1].createdAt;
    }
    return count;
  }

  const loggedInUsersById = new Map(loggedInUsers.map((u) => [u.id, u]));

  const conversationsToVerify = [...sentOkByConversation.keys()];
  await mapWithConcurrency(conversationsToVerify, 10, async (conversationId) => {
    const expectedCount = sentOkByConversation.get(conversationId);
    // Precisa do token de um MEMBRO de verdade da conversa — o servidor
    // responde 403 para quem não é membro (§7.1), então qualquer token
    // autenticado ao acaso não serve aqui.
    const memberWithToken = (conversationMembersById.get(conversationId) ?? [])
      .map((userId) => loggedInUsersById.get(userId))
      .find(Boolean);

    if (!memberWithToken) {
      verificationCsv.writeRow({
        conversationId,
        conversationType: conversationTypeById.get(conversationId),
        expectedCount,
        actualCountInMongo: '',
        match: 'sem membro logado para verificar',
      });
      return;
    }

    const actualCount = await countMessagesSince(memberWithToken.token, conversationId, regimeStartedAt);
    verificationCsv.writeRow({
      conversationId,
      conversationType: conversationTypeById.get(conversationId),
      expectedCount,
      actualCountInMongo: actualCount,
      match: expectedCount === actualCount,
    });
  });

  for (const { socket } of connectedSockets.values()) socket.disconnect();

  await Promise.all([loginsCsv.close(), connectionsCsv.close(), messagesCsv.close(), deliveriesCsv.close(), verificationCsv.close()]);

  const totalSent = [...sentOkByConversation.values()].reduce((a, b) => a + b, 0);
  const summary = {
    targetUrl: config.targetUrl,
    seed: config.seed,
    regimeMs: config.regimeMs,
    regimeStartedAt,
    usersSeeded: seed.users.length,
    loginsOk: loggedInUsers.length,
    connectionsOk: connectedSockets.size,
    messagesSentOk: totalSent,
    conversationsTouched: conversationsToVerify.length,
  };
  writeFileSync(`${outDir}/summary.json`, JSON.stringify(summary, null, 2));

  console.log(`[run] concluído. Resultados em ${outDir}/`);
  console.log(JSON.stringify(summary, null, 2));
}

main().catch((err) => {
  console.error('[run] FALHOU:', err);
  process.exit(1);
});
