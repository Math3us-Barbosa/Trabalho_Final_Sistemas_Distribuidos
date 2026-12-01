#!/usr/bin/env node
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { execFileSync } from 'node:child_process';
import { io } from 'socket.io-client';
import { parseArgs } from './cli.js';
import { createHttpClient } from './httpClient.js';
import { mapWithConcurrency } from './concurrency.js';
import { createCsvWriter } from './csv.js';
import { readCsv } from './csvReader.js';
import { renderBarChart } from './charts.js';

/**
 * CE-3 — Resiliência (§12.4): "O serviço continua com falha de
 * componentes?" Três rodadas independentes, cada uma injetando uma
 * falha real via `docker stop` durante a operação normal, medindo
 * tempo de recuperação e integridade (perdas/duplicatas):
 *
 *   --rodada chat-kill           : docker stop chat-2 durante o regime
 *   --rodada mongo-primary-kill  : docker stop no primário do Mongo durante o regime
 *   --rodada auth-login-kill     : docker stop auth-1 durante o login em massa
 *
 * Diferente do CE-1 (`run.js`), aqui a conexão usa `reconnection: true`
 * (como um cliente de verdade, §6.6) e o envio reenvia com o MESMO
 * `clientMsgId` quando falha (§8) — é exatamente esse comportamento
 * que o estudo verifica.
 */
const DEFAULTS = {
  rodada: '', // obrigatório: chat-kill | mongo-primary-kill | auth-login-kill
  seed: 'results/ce1/seed.json', // reusa o cenário-base do CE-1, de propósito
  targetUrl: process.env.TARGET_URL ?? 'http://localhost',
  regimeMs: 90_000, // mais curto que o cenário-base (180s): o foco é a janela de falha/recuperação, não vazão
  killAtMs: 20_000, // quando, dentro do regime, injetar a falha
  restoreAfterMs: 20_000, // quanto esperar após a falha antes de restaurar o componente
  minIntervalMs: 2000,
  maxIntervalMs: 4000,
  groupRatio: 0.8,
  ackTimeoutMs: 4000,
  maxSendAttempts: 5,
  concurrency: 30,
};

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function dockerStop(container) {
  console.log(`[ce3] $ docker stop ${container}`);
  execFileSync('docker', ['stop', container], { stdio: 'inherit' });
}

function dockerStart(container) {
  console.log(`[ce3] $ docker start ${container}`);
  execFileSync('docker', ['start', container], { stdio: 'inherit' });
}

function dockerIsHealthy(container) {
  try {
    const status = execFileSync('docker', ['inspect', container, '--format', '{{.State.Health.Status}}'], {
      stdio: ['ignore', 'pipe', 'ignore'],
    })
      .toString()
      .trim();
    return status === 'healthy';
  } catch {
    return false;
  }
}

async function waitUntilHealthy(container, timeoutMs = 60_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (dockerIsHealthy(container)) return true;
    await delay(1000);
  }
  return false;
}

// --- Mongo: achar o primário consultando qualquer nó vivo -------------------
const MONGO_NODES = ['mongo-1', 'mongo-2', 'mongo-3'];

function queryReplicaSetMembers() {
  for (const node of MONGO_NODES) {
    try {
      const out = execFileSync(
        'docker',
        ['exec', node, 'mongosh', '--quiet', '--eval', 'JSON.stringify(rs.status().members.map(m => ({ name: m.name, state: m.stateStr })))'],
        { stdio: ['ignore', 'pipe', 'ignore'] },
      )
        .toString()
        .trim();
      return JSON.parse(out);
    } catch {
      continue; // este nó pode estar parado ou ainda não respondendo
    }
  }
  throw new Error('nenhum nó do Mongo respondeu a rs.status()');
}

function getPrimaryContainerName() {
  const members = queryReplicaSetMembers();
  const primary = members.find((m) => m.state === 'PRIMARY');
  return primary ? primary.name.split(':')[0] : null;
}

async function waitForNewPrimary(previousPrimary, timeoutMs = 60_000) {
  const deadline = Date.now() + timeoutMs;
  const start = Date.now();
  while (Date.now() < deadline) {
    try {
      const members = queryReplicaSetMembers();
      const primary = members.find((m) => m.state === 'PRIMARY');
      if (primary) {
        const name = primary.name.split(':')[0];
        if (name !== previousPrimary) {
          return { elapsedMs: Date.now() - start, newPrimary: name };
        }
      }
    } catch {
      // replica set pode estar temporariamente sem quórum de leitura; segue tentando
    }
    await delay(500);
  }
  return { elapsedMs: null, newPrimary: null };
}

// --- cenário (mesma estrutura de run.js) ------------------------------------
function buildConversationMaps(seed) {
  const conversationsByUser = new Map();
  const conversationTypeById = new Map();
  const conversationMembersById = new Map();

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

  return { conversationsByUser, conversationTypeById, conversationMembersById };
}

// =============================================================================
// Rodada: chat-kill
// =============================================================================
async function runChatKill(config, outDir) {
  const seed = JSON.parse(readFileSync(config.seed, 'utf8'));
  const http = createHttpClient(config.targetUrl);
  const { conversationsByUser, conversationTypeById } = buildConversationMaps(seed);

  const loginsCsv = createCsvWriter(`${outDir}/logins.csv`, ['username', 'latencyMs', 'ok']);
  const messagesCsv = createCsvWriter(`${outDir}/messages.csv`, [
    'messageId', 'senderUsername', 'conversationId', 'conversationType', 'senderInstanceId',
    'sendAt', 'ackLatencyMs', 'ackOk', 'attempts', 'expectedRecipients',
  ]);
  const connectionEventsCsv = createCsvWriter(`${outDir}/connection-events.csv`, [
    'elapsedMs', 'username', 'event', 'instanceId', 'detail',
  ]);
  const eventsCsv = createCsvWriter(`${outDir}/events.csv`, ['elapsedMs', 'event', 'detail']);

  console.log(`[ce3:chat-kill] login concorrente de ${seed.users.length} usuários...`);
  const loginResults = await mapWithConcurrency(seed.users, config.concurrency, async (u) => {
    const start = performance.now();
    const res = await http.login(u.username, seed.password);
    loginsCsv.writeRow({ username: u.username, latencyMs: (performance.now() - start).toFixed(1), ok: res.ok });
    return res.ok ? { id: u.id, username: u.username, token: res.body.token } : null;
  });
  const users = loginResults.filter(Boolean);
  console.log(`[ce3:chat-kill] login: ${users.length}/${seed.users.length} ok.`);

  const t0 = performance.now();
  const connected = new Map(); // userId -> { socket, username, instanceId, connected, disconnectedAt }

  console.log(`[ce3:chat-kill] conectando ${users.length} usuários (reconnection habilitada)...`);
  await mapWithConcurrency(users, config.concurrency, (user) => new Promise((resolve) => {
    const socket = io(config.targetUrl, { auth: { token: user.token }, transports: ['websocket'], reconnection: true });
    const state = { socket, username: user.username, instanceId: null, connected: false, disconnectedAt: null };
    connected.set(user.id, state);

    socket.on('session', ({ instanceId }) => {
      const elapsedMs = (performance.now() - t0).toFixed(0);
      if (state.disconnectedAt !== null) {
        const recoveryMs = performance.now() - state.disconnectedAt;
        connectionEventsCsv.writeRow({ elapsedMs, username: user.username, event: 'reconnected', instanceId, detail: `recoveryMs=${recoveryMs.toFixed(0)}` });
        state.disconnectedAt = null;
      } else {
        connectionEventsCsv.writeRow({ elapsedMs, username: user.username, event: 'session', instanceId, detail: '' });
      }
      state.instanceId = instanceId;
      state.connected = true;
      resolve();
    });
    socket.on('disconnect', (reason) => {
      state.connected = false;
      state.disconnectedAt = performance.now();
      connectionEventsCsv.writeRow({
        elapsedMs: (performance.now() - t0).toFixed(0), username: user.username, event: 'disconnected', instanceId: state.instanceId, detail: reason,
      });
    });

    setTimeout(resolve, 8000); // não trava para sempre se uma conexão específica falhar
  }));
  console.log(`[ce3:chat-kill] conectados: ${[...connected.values()].filter((s) => s.connected).length}/${users.length}`);

  const sentOkByConversation = new Map();

  function pickTarget(userId) {
    const bucket = conversationsByUser.get(userId);
    if (!bucket) return null;
    const wantGroup = Math.random() < config.groupRatio;
    let pool = wantGroup ? bucket.groups : bucket.privates;
    if (pool.length === 0) pool = wantGroup ? bucket.privates : bucket.groups;
    if (pool.length === 0) return null;
    const chosen = pool[Math.floor(Math.random() * pool.length)];
    return { conversationId: chosen.id, type: conversationTypeById.get(chosen.id), memberUserIds: chosen.memberUserIds };
  }

  async function sendWithRetry(state, target, clientMsgId) {
    const deadline = performance.now() + config.ackTimeoutMs * (config.maxSendAttempts + 2);
    let attempts = 0;
    while (attempts < config.maxSendAttempts && performance.now() < deadline) {
      if (!state.connected) {
        await delay(300);
        continue;
      }
      attempts += 1;
      const ack = await Promise.race([
        new Promise((resolve) => state.socket.emit('message:send', { conversationId: target.conversationId, content: `ce3 ${clientMsgId}`, clientMsgId }, resolve)),
        delay(config.ackTimeoutMs).then(() => null),
      ]);
      if (ack?.ok) return { ok: true, attempts };
      await delay(500);
    }
    return { ok: false, attempts };
  }

  async function userLoop(userId, regimeEndAt) {
    const state = connected.get(userId);
    while (performance.now() < regimeEndAt) {
      await delay(config.minIntervalMs + Math.random() * (config.maxIntervalMs - config.minIntervalMs));
      if (performance.now() >= regimeEndAt) break;

      const target = pickTarget(userId);
      if (!target) continue;

      const clientMsgId = randomUUID();
      const sendAt = new Date().toISOString();
      const sendPerf = performance.now();
      const expectedRecipients = target.memberUserIds.filter((id) => id !== userId && connected.has(id)).length;

      const result = await sendWithRetry(state, target, clientMsgId);

      messagesCsv.writeRow({
        messageId: clientMsgId,
        senderUsername: state.username,
        conversationId: target.conversationId,
        conversationType: target.type,
        senderInstanceId: state.instanceId,
        sendAt,
        ackLatencyMs: (performance.now() - sendPerf).toFixed(1),
        ackOk: result.ok,
        attempts: result.attempts,
        expectedRecipients,
      });
      if (result.ok) sentOkByConversation.set(target.conversationId, (sentOkByConversation.get(target.conversationId) ?? 0) + 1);
    }
  }

  eventsCsv.writeRow({ elapsedMs: (performance.now() - t0).toFixed(0), event: 'regime:start', detail: '' });
  const regimeEndAt = performance.now() + config.regimeMs;
  const loopPromise = Promise.all([...connected.keys()].map((userId) => userLoop(userId, regimeEndAt)));

  await delay(config.killAtMs);
  const affectedUsers = [...connected.values()].filter((s) => s.instanceId === 'chat-2').map((s) => s.username);
  eventsCsv.writeRow({ elapsedMs: (performance.now() - t0).toFixed(0), event: 'failure:injected', detail: `docker stop chat-2 (usuários afetados: ${affectedUsers.length})` });
  dockerStop('chat-2');

  await delay(config.restoreAfterMs);
  dockerStart('chat-2');
  const healthy = await waitUntilHealthy('chat-2', 60_000);
  eventsCsv.writeRow({ elapsedMs: (performance.now() - t0).toFixed(0), event: 'failure:restored', detail: `docker start chat-2 (healthy=${healthy})` });

  await loopPromise;
  eventsCsv.writeRow({ elapsedMs: (performance.now() - t0).toFixed(0), event: 'regime:end', detail: '' });

  await delay(4000); // entregas em trânsito
  await Promise.all([loginsCsv.close(), messagesCsv.close(), connectionEventsCsv.close(), eventsCsv.close()]);
  for (const { socket } of connected.values()) socket.disconnect();

  return { seed, http, users, sentOkByConversation, affectedUsersCount: affectedUsers.length };
}

// =============================================================================
// Rodada: mongo-primary-kill
// =============================================================================
async function runMongoPrimaryKill(config, outDir) {
  const seed = JSON.parse(readFileSync(config.seed, 'utf8'));
  const http = createHttpClient(config.targetUrl);
  const { conversationsByUser, conversationTypeById } = buildConversationMaps(seed);

  const loginsCsv = createCsvWriter(`${outDir}/logins.csv`, ['username', 'latencyMs', 'ok']);
  const messagesCsv = createCsvWriter(`${outDir}/messages.csv`, [
    'messageId', 'senderUsername', 'conversationId', 'conversationType', 'senderInstanceId',
    'sendAt', 'ackLatencyMs', 'ackOk', 'attempts', 'expectedRecipients',
  ]);
  const eventsCsv = createCsvWriter(`${outDir}/events.csv`, ['elapsedMs', 'event', 'detail']);

  console.log(`[ce3:mongo-primary-kill] login concorrente de ${seed.users.length} usuários...`);
  const loginResults = await mapWithConcurrency(seed.users, config.concurrency, async (u) => {
    const start = performance.now();
    const res = await http.login(u.username, seed.password);
    loginsCsv.writeRow({ username: u.username, latencyMs: (performance.now() - start).toFixed(1), ok: res.ok });
    return res.ok ? { id: u.id, username: u.username, token: res.body.token } : null;
  });
  const users = loginResults.filter(Boolean);

  const t0 = performance.now();
  const connected = new Map();

  console.log(`[ce3:mongo-primary-kill] conectando ${users.length} usuários...`);
  await mapWithConcurrency(users, config.concurrency, (user) => new Promise((resolve) => {
    const socket = io(config.targetUrl, { auth: { token: user.token }, transports: ['websocket'], reconnection: true });
    const state = { socket, username: user.username, instanceId: null, connected: false };
    connected.set(user.id, state);
    socket.on('session', ({ instanceId }) => { state.instanceId = instanceId; state.connected = true; resolve(); });
    socket.on('disconnect', () => { state.connected = false; });
    setTimeout(resolve, 8000);
  }));
  console.log(`[ce3:mongo-primary-kill] conectados: ${[...connected.values()].filter((s) => s.connected).length}/${users.length}`);

  const sentOkByConversation = new Map();

  function pickTarget(userId) {
    const bucket = conversationsByUser.get(userId);
    if (!bucket) return null;
    const wantGroup = Math.random() < config.groupRatio;
    let pool = wantGroup ? bucket.groups : bucket.privates;
    if (pool.length === 0) pool = wantGroup ? bucket.privates : bucket.groups;
    if (pool.length === 0) return null;
    const chosen = pool[Math.floor(Math.random() * pool.length)];
    return { conversationId: chosen.id, type: conversationTypeById.get(chosen.id), memberUserIds: chosen.memberUserIds };
  }

  async function sendWithRetry(state, target, clientMsgId) {
    const deadline = performance.now() + config.ackTimeoutMs * (config.maxSendAttempts + 2);
    let attempts = 0;
    while (attempts < config.maxSendAttempts && performance.now() < deadline) {
      if (!state.connected) { await delay(300); continue; }
      attempts += 1;
      const ack = await Promise.race([
        new Promise((resolve) => state.socket.emit('message:send', { conversationId: target.conversationId, content: `ce3 ${clientMsgId}`, clientMsgId }, resolve)),
        delay(config.ackTimeoutMs).then(() => null),
      ]);
      if (ack?.ok) return { ok: true, attempts };
      await delay(500);
    }
    return { ok: false, attempts };
  }

  async function userLoop(userId, regimeEndAt) {
    const state = connected.get(userId);
    while (performance.now() < regimeEndAt) {
      await delay(config.minIntervalMs + Math.random() * (config.maxIntervalMs - config.minIntervalMs));
      if (performance.now() >= regimeEndAt) break;
      const target = pickTarget(userId);
      if (!target) continue;

      const clientMsgId = randomUUID();
      const sendAt = new Date().toISOString();
      const sendPerf = performance.now();
      const expectedRecipients = target.memberUserIds.filter((id) => id !== userId && connected.has(id)).length;
      const result = await sendWithRetry(state, target, clientMsgId);

      messagesCsv.writeRow({
        messageId: clientMsgId, senderUsername: state.username, conversationId: target.conversationId,
        conversationType: target.type, senderInstanceId: state.instanceId, sendAt,
        ackLatencyMs: (performance.now() - sendPerf).toFixed(1), ackOk: result.ok, attempts: result.attempts, expectedRecipients,
      });
      if (result.ok) sentOkByConversation.set(target.conversationId, (sentOkByConversation.get(target.conversationId) ?? 0) + 1);
    }
  }

  const originalPrimary = getPrimaryContainerName();
  console.log(`[ce3:mongo-primary-kill] primário atual: ${originalPrimary}`);
  eventsCsv.writeRow({ elapsedMs: (performance.now() - t0).toFixed(0), event: 'regime:start', detail: `primário inicial: ${originalPrimary}` });

  const regimeEndAt = performance.now() + config.regimeMs;
  const loopPromise = Promise.all([...connected.keys()].map((userId) => userLoop(userId, regimeEndAt)));

  await delay(config.killAtMs);
  const failureInjectedPerf = performance.now();
  eventsCsv.writeRow({ elapsedMs: (failureInjectedPerf - t0).toFixed(0), event: 'failure:injected', detail: `docker stop ${originalPrimary} (primário)` });
  dockerStop(originalPrimary);
  // `dockerStop` (execFileSync) só retorna quando o container de fato
  // parou — se o processo não sai rápido no SIGTERM, o Docker espera
  // até o grace period (10s por padrão) antes do SIGKILL. Esse tempo
  // conta como parte da recuperação observável (é tempo real em que o
  // primário está fora), então a referência para medir a eleição é
  // `failureInjectedPerf` (antes do stop), não o instante em que
  // `waitForNewPrimary` começa a sondar (depois do stop já ter retornado).

  console.log('[ce3:mongo-primary-kill] aguardando eleição de um novo primário...');
  const election = await waitForNewPrimary(originalPrimary, 60_000);
  const totalRecoveryMs = performance.now() - failureInjectedPerf;
  eventsCsv.writeRow({
    elapsedMs: (performance.now() - t0).toFixed(0), event: 'election:completed',
    detail: `novoPrimario=${election.newPrimary} totalRecoveryMs=${totalRecoveryMs.toFixed(0)} (dos quais sondagem pós-stop=${election.elapsedMs}ms)`,
  });
  console.log(`[ce3:mongo-primary-kill] novo primário: ${election.newPrimary} (recuperação total: ${totalRecoveryMs.toFixed(0)}ms, dos quais ${election.elapsedMs}ms de sondagem após o "docker stop" retornar)`);

  await delay(config.restoreAfterMs);
  dockerStart(originalPrimary);
  const healthy = await waitUntilHealthy(originalPrimary, 60_000);
  eventsCsv.writeRow({ elapsedMs: (performance.now() - t0).toFixed(0), event: 'failure:restored', detail: `docker start ${originalPrimary} (healthy=${healthy})` });

  await loopPromise;
  eventsCsv.writeRow({ elapsedMs: (performance.now() - t0).toFixed(0), event: 'regime:end', detail: '' });

  await delay(4000);
  await Promise.all([loginsCsv.close(), messagesCsv.close(), eventsCsv.close()]);
  for (const { socket } of connected.values()) socket.disconnect();

  return {
    seed, http, users, sentOkByConversation,
    totalRecoveryMs, pollingElectionMs: election.elapsedMs, originalPrimary, newPrimary: election.newPrimary,
  };
}

// =============================================================================
// Rodada: auth-login-kill
// =============================================================================
async function runAuthLoginKill(config, outDir) {
  const seed = JSON.parse(readFileSync(config.seed, 'utf8'));
  const http = createHttpClient(config.targetUrl);

  const loginsCsv = createCsvWriter(`${outDir}/logins.csv`, ['elapsedMs', 'username', 'latencyMs', 'ok', 'error']);
  const eventsCsv = createCsvWriter(`${outDir}/events.csv`, ['elapsedMs', 'event', 'detail']);

  const t0 = performance.now();
  eventsCsv.writeRow({ elapsedMs: '0', event: 'login:start', detail: `${seed.users.length} usuários` });

  // Dispara os 100 logins SEM aguardar ainda — a queda precisa ser
  // sequenciada de propósito (não numa corrida via setTimeout): 100
  // logins concorrentes terminam rápido demais (quase sempre bem menos
  // de 1s neste ambiente) para um delay arbitrário garantir qualquer
  // sobreposição de verdade. `dockerStop` (bloqueante) só roda depois
  // de um atraso curto — tempo do primeiro lote já estar em voo — e o
  // restante dos logins só é aguardado DEPOIS do stop retornar, então
  // a janela de indisponibilidade de auth-1 cobre garantidamente parte
  // do login em massa (§12.4).
  const loginPromise = mapWithConcurrency(seed.users, config.concurrency, async (u) => {
    const start = performance.now();
    try {
      const res = await http.login(u.username, seed.password);
      loginsCsv.writeRow({
        elapsedMs: (start - t0).toFixed(0), username: u.username, latencyMs: (performance.now() - start).toFixed(1), ok: res.ok, error: res.ok ? '' : JSON.stringify(res.body),
      });
      return res.ok;
    } catch (err) {
      loginsCsv.writeRow({ elapsedMs: (start - t0).toFixed(0), username: u.username, latencyMs: (performance.now() - start).toFixed(1), ok: false, error: err.message });
      return false;
    }
  });

  await delay(100);
  eventsCsv.writeRow({ elapsedMs: (performance.now() - t0).toFixed(0), event: 'failure:injected', detail: 'docker stop auth-1' });
  dockerStop('auth-1');

  const results = await loginPromise;

  eventsCsv.writeRow({ elapsedMs: (performance.now() - t0).toFixed(0), event: 'login:end', detail: `${results.filter(Boolean).length}/${results.length} ok` });

  dockerStart('auth-1');
  const healthy = await waitUntilHealthy('auth-1', 60_000);
  eventsCsv.writeRow({ elapsedMs: (performance.now() - t0).toFixed(0), event: 'failure:restored', detail: `docker start auth-1 (healthy=${healthy})` });

  await Promise.all([loginsCsv.close(), eventsCsv.close()]);

  return { seed, loginsOk: results.filter(Boolean).length, loginsTotal: results.length };
}

// =============================================================================
// Verificação de integridade: perdas e duplicatas (comum a chat-kill e mongo-primary-kill)
// =============================================================================
async function verifyIntegrity({ outDir, http, users, sentOkByConversation, conversationMembersById, rodadaStartedAtIso }) {
  const usersById = new Map(users.map((u) => [u.id, u]));
  const verificationCsv = createCsvWriter(`${outDir}/verification.csv`, ['conversationId', 'expectedCount', 'actualCountInMongo', 'match']);

  let totalExpected = 0;
  let totalActual = 0;
  let totalLost = 0;
  let totalDuplicated = 0;

  async function fetchAllSince(token, conversationId, sinceIso) {
    const all = [];
    let after = sinceIso;
    for (;;) {
      const res = await http.getMessages(token, conversationId, { after, limit: 100 });
      if (!res.ok) throw new Error(`GET messages falhou: HTTP ${res.status}`);
      all.push(...res.body);
      if (res.body.length < 100) break;
      after = res.body[res.body.length - 1].createdAt;
    }
    return all;
  }

  for (const [conversationId, expectedCount] of sentOkByConversation.entries()) {
    const memberWithToken = (conversationMembersById.get(conversationId) ?? []).map((id) => usersById.get(id)).find(Boolean);
    if (!memberWithToken) continue;

    const persisted = await fetchAllSince(memberWithToken.token, conversationId, rodadaStartedAtIso);
    const actualCount = persisted.length;

    // Duplicatas de verdade: mais de uma mensagem persistida com o mesmo clientMsgId.
    const byClientMsgId = new Map();
    for (const m of persisted) byClientMsgId.set(m.clientMsgId, (byClientMsgId.get(m.clientMsgId) ?? 0) + 1);
    const duplicatedHere = [...byClientMsgId.values()].filter((count) => count > 1).length;

    totalExpected += expectedCount;
    totalActual += actualCount;
    totalDuplicated += duplicatedHere;
    if (actualCount < expectedCount) totalLost += expectedCount - actualCount;

    verificationCsv.writeRow({ conversationId, expectedCount, actualCountInMongo: actualCount, match: actualCount === expectedCount });
  }
  await verificationCsv.close();

  return { totalExpected, totalActual, totalLost, totalDuplicated };
}

// =============================================================================
async function main() {
  const config = parseArgs(process.argv.slice(2), DEFAULTS);
  if (!['chat-kill', 'mongo-primary-kill', 'auth-login-kill'].includes(config.rodada)) {
    throw new Error('--rodada deve ser "chat-kill", "mongo-primary-kill" ou "auth-login-kill"');
  }

  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const outDir = `results/ce3/${config.rodada}/${timestamp}`;
  mkdirSync(outDir, { recursive: true });
  console.log(`[ce3] rodada=${config.rodada} | saída=${outDir}`);

  const rodadaStartedAtIso = new Date().toISOString();

  if (config.rodada === 'auth-login-kill') {
    const result = await runAuthLoginKill(config, outDir);

    const logins = readCsv(`${outDir}/logins.csv`);
    const bucketMs = 100; // janela inteira dura ~1-2s: bucket de 2s colapsaria tudo numa barra só
    const byElapsedBucket = new Map();
    for (const r of logins) {
      const idx = Math.floor(Number(r.elapsedMs) / bucketMs);
      if (!byElapsedBucket.has(idx)) byElapsedBucket.set(idx, []);
      byElapsedBucket.get(idx).push(Number(r.latencyMs));
    }
    const sortedIdx = [...byElapsedBucket.keys()].sort((a, b) => a - b);
    const labels = sortedIdx.map((i) => `${i * bucketMs}ms`);
    const values = sortedIdx.map((i) => {
      const vals = byElapsedBucket.get(i).sort((a, b) => a - b);
      return Math.round(vals[Math.floor(vals.length / 2)]);
    });
    renderBarChart({
      title: 'CE-3 auth-login-kill — latência de login (p50, ms) ao longo do tempo',
      labels, values, filePath: `${outDir}/login-latency-over-time.png`, color: '#dc2626', yLabel: 'ms',
    });

    const summary = {
      estudo: 'CE-3 — Resiliência',
      rodada: 'auth-login-kill',
      outDir,
      loginsOk: result.loginsOk,
      loginsTotal: result.loginsTotal,
      mensagensPerdidas: null,
      mensagensDuplicadas: null,
      observacao: 'Rodada sem envio de mensagens — não se aplica perda/duplicata de mensagem.',
    };
    writeFileSync(`${outDir}/ce3-summary.json`, JSON.stringify(summary, null, 2));

    console.log('\n=== CE-3 / auth-login-kill — evidência (§12.4) ===');
    console.log(`Logins concluídos: ${result.loginsOk}/${result.loginsTotal}`);
    console.log(`Gráfico: ${outDir}/login-latency-over-time.png`);
    console.log(`Resultados completos em ${outDir}/`);
    return;
  }

  const { conversationMembersById } = buildConversationMaps(JSON.parse(readFileSync(config.seed, 'utf8')));

  let result;
  if (config.rodada === 'chat-kill') {
    result = await runChatKill(config, outDir);
  } else {
    result = await runMongoPrimaryKill(config, outDir);
  }

  const integrity = await verifyIntegrity({
    outDir, http: result.http, users: result.users, sentOkByConversation: result.sentOkByConversation,
    conversationMembersById, rodadaStartedAtIso,
  });

  // --- gráfico: latência de ack ao longo do tempo (mostra queda e recuperação) ---
  const messages = readCsv(`${outDir}/messages.csv`);
  const byBucket = new Map();
  const firstSendAt = Math.min(...messages.map((m) => new Date(m.sendAt).getTime()));
  for (const m of messages) {
    const idx = Math.floor((new Date(m.sendAt).getTime() - firstSendAt) / 5000);
    if (!byBucket.has(idx)) byBucket.set(idx, []);
    byBucket.get(idx).push(Number(m.ackLatencyMs));
  }
  const sortedIdx = [...byBucket.keys()].sort((a, b) => a - b);
  renderBarChart({
    title: `CE-3 ${config.rodada} — latência de ack (p50, ms) ao longo do tempo`,
    labels: sortedIdx.map((i) => `${i * 5}s`),
    values: sortedIdx.map((i) => {
      const vals = byBucket.get(i).sort((a, b) => a - b);
      return Math.round(vals[Math.floor(vals.length / 2)]);
    }),
    filePath: `${outDir}/ack-latency-over-time.png`,
    color: '#dc2626',
    yLabel: 'ms',
  });

  // --- tempo de recuperação -------------------------------------------------
  let recoveryMs = null;
  let recoveryDetail = '';
  if (config.rodada === 'chat-kill') {
    const events = readCsv(`${outDir}/connection-events.csv`);
    const reconnections = events.filter((e) => e.event === 'reconnected').map((e) => Number(e.detail.replace('recoveryMs=', '')));
    if (reconnections.length > 0) {
      reconnections.sort((a, b) => a - b);
      recoveryMs = reconnections[Math.floor(reconnections.length / 2)]; // mediana
      recoveryDetail = `mediana de ${reconnections.length} reconexões (min=${reconnections[0].toFixed(0)}ms, max=${reconnections[reconnections.length - 1].toFixed(0)}ms)`;
    }
  } else {
    recoveryMs = result.totalRecoveryMs;
    recoveryDetail = `eleição: ${result.originalPrimary} -> ${result.newPrimary} (inclui o tempo do "docker stop" até retornar; sondagem pós-stop sozinha: ${result.pollingElectionMs}ms)`;
  }

  const summary = {
    estudo: 'CE-3 — Resiliência',
    rodada: config.rodada,
    outDir,
    tempoRecuperacaoMs: recoveryMs,
    tempoRecuperacaoDetalhe: recoveryDetail,
    mensagensEsperadas: integrity.totalExpected,
    mensagensPersistidas: integrity.totalActual,
    mensagensPerdidas: integrity.totalLost,
    mensagensDuplicadas: integrity.totalDuplicated,
  };
  writeFileSync(`${outDir}/ce3-summary.json`, JSON.stringify(summary, null, 2));

  console.log(`\n=== CE-3 / ${config.rodada} — evidência (§12.4) ===`);
  console.log(`Tempo de recuperação: ${recoveryMs === null ? '—' : recoveryMs.toFixed(0) + 'ms'} (${recoveryDetail})`);
  console.log(`Mensagens esperadas (ack ok): ${integrity.totalExpected}`);
  console.log(`Mensagens persistidas encontradas: ${integrity.totalActual}`);
  console.log(`Mensagens perdidas: ${integrity.totalLost}`);
  console.log(`Mensagens duplicadas: ${integrity.totalDuplicated}`);
  console.log(`Gráfico: ${outDir}/ack-latency-over-time.png`);
  console.log(`Resultados completos em ${outDir}/`);
}

main().catch((err) => {
  console.error('[ce3] FALHOU:', err);
  process.exit(1);
});
