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
import { renderLineChart, renderBarChart } from './charts.js';
import { summarizeLatencies } from './stats.js';

/**
 * CE-2 — Escalabilidade (§9, §12.4): "Adicionar servidores aumenta a
 * capacidade?" Roda o mesmo cenário com 1, 2 e 3 réplicas do chat,
 * cada uma limitada a `cpus: 0.5` (compose.loadtest.yml — AD-09),
 * aplicando carga em DEGRAUS crescentes (número de usuários ativos
 * simultaneamente), para encontrar o "joelho" de cada configuração:
 * o ponto em que p95 de latência dispara.
 *
 * `--calibrate`: ensaio rápido e grosseiro (só 1 réplica, poucos
 * degraus, curtos) para descobrir a faixa certa de carga antes de
 * gastar tempo com o teste completo nas 3 configurações.
 */
const CHAT_NAMES = ['chat-1', 'chat-2', 'chat-3'];
const EXPECTED_NANO_CPUS = '500000000'; // cpus: "0.5" em nanoCPUs

const DEFAULTS = {
  seed: 'results/ce1/seed.json',
  targetUrl: process.env.TARGET_URL ?? 'http://localhost',
  replicaCounts: '1,2,3',
  steps: '10,20,30,40,50,60,70,80,90,100',
  stepMs: 20_000,
  settleMs: 3000, // folga após cada degrau, para entregas tardias assentarem
  concurrency: 30,
  groupRatio: 0.8,
  ackTimeoutMs: 4000,
  maxSendAttempts: 3,
  // Cadência por usuário ativo. O cenário-base (§12.4) usa 2-4s, mas o
  // seed tem só 100 usuários: pra alcançar o joelho de saturação com 1
  // réplica a 0.5 CPU sem extrapolar o seed, a carga por degrau precisa
  // vir de uma cadência mais rápida, não de mais usuários (calibrado).
  minIntervalMs: 2000,
  maxIntervalMs: 4000,
  // Aquecimento antes do degrau 1 (conexões novas, pool do Mongo, JIT
  // do Node): sem isso o primeiro degrau carrega um pico artificial de
  // latência que não é efeito da carga (visto na calibração bruta).
  warmupMs: 6000,
};

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseIntList(str) {
  return str.split(',').map((s) => Number(s.trim())).filter((n) => Number.isFinite(n));
}

function dockerIsRunning(name) {
  try {
    const out = execFileSync('docker', ['inspect', name, '--format', '{{.State.Running}}'], {
      stdio: ['ignore', 'pipe', 'ignore'],
    }).toString().trim();
    return out === 'true';
  } catch {
    return false;
  }
}

function dockerIsHealthy(name) {
  try {
    const status = execFileSync('docker', ['inspect', name, '--format', '{{.State.Health.Status}}'], {
      stdio: ['ignore', 'pipe', 'ignore'],
    }).toString().trim();
    return status === 'healthy';
  } catch {
    return false;
  }
}

async function waitUntilHealthy(name, timeoutMs = 60_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (dockerIsHealthy(name)) return true;
    await delay(1000);
  }
  return false;
}

/**
 * Ajusta quantas réplicas do chat estão de pé (as N primeiras de
 * `CHAT_NAMES`), parando/ligando containers — não usa `docker compose
 * --scale` porque cada réplica é um serviço nomeado separado (§13),
 * não uma única definição escalável.
 */
async function setReplicaCount(n) {
  for (let i = 0; i < CHAT_NAMES.length; i += 1) {
    const name = CHAT_NAMES[i];
    const shouldBeUp = i < n;
    const isUp = dockerIsRunning(name);
    if (shouldBeUp && !isUp) {
      console.log(`[ce2] $ docker start ${name}`);
      execFileSync('docker', ['start', name], { stdio: 'inherit' });
      await waitUntilHealthy(name);
    } else if (!shouldBeUp && isUp) {
      console.log(`[ce2] $ docker stop ${name}`);
      execFileSync('docker', ['stop', name], { stdio: 'inherit' });
    }
  }
  // Folga para o resolver do Nginx (valid=10s) e o healthcheck passivo
  // (fail_timeout=10s) estabilizarem antes de medir qualquer coisa.
  await delay(12_000);
}

function checkCpuCap(names) {
  for (const name of names) {
    const nanoCpus = execFileSync('docker', ['inspect', name, '--format', '{{.HostConfig.NanoCpus}}'], {
      stdio: ['ignore', 'pipe', 'ignore'],
    }).toString().trim();
    if (nanoCpus !== EXPECTED_NANO_CPUS) {
      throw new Error(
        `"${name}" não está com o limite de CPU do CE-2 aplicado (NanoCpus=${nanoCpus}, esperado ${EXPECTED_NANO_CPUS}). ` +
          `Suba com "docker compose -f docker-compose.yml -f compose.loadtest.yml up -d --build".`,
      );
    }
  }
}

function buildConversationMaps(seed) {
  const conversationsByUser = new Map();
  const conversationTypeById = new Map();
  for (const user of seed.users) conversationsByUser.set(user.id, { groups: [], privates: [] });
  for (const group of seed.groups) {
    conversationTypeById.set(group.id, 'group');
    for (const userId of group.memberUserIds) {
      conversationsByUser.get(userId)?.groups.push({ id: group.id, memberUserIds: group.memberUserIds });
    }
  }
  for (const priv of seed.privateConversations) {
    conversationTypeById.set(priv.id, 'private');
    conversationsByUser.get(priv.userAId)?.privates.push({ id: priv.id, memberUserIds: [priv.userAId, priv.userBId] });
    conversationsByUser.get(priv.userBId)?.privates.push({ id: priv.id, memberUserIds: [priv.userAId, priv.userBId] });
  }
  return { conversationsByUser, conversationTypeById };
}

/**
 * Roda a sequência de degraus para UMA configuração (N réplicas do
 * chat), gravando messages.csv/deliveries.csv/generator-cpu.csv
 * (granulares) e steps.csv (agregado, uma linha por degrau).
 */
async function runConfig({ replicaCount, steps, stepMs, settleMs, outDir, seed, cfg }) {
  mkdirSync(outDir, { recursive: true });

  console.log(`[ce2] configurando ${replicaCount} réplica(s) do chat...`);
  await setReplicaCount(replicaCount);
  checkCpuCap(CHAT_NAMES.slice(0, replicaCount));
  console.log(`[ce2] topologia OK (${replicaCount} réplica(s), cpus=0.5 cada).`);

  const http = createHttpClient(cfg.targetUrl);
  const { conversationsByUser, conversationTypeById } = buildConversationMaps(seed);

  console.log(`[ce2] login concorrente de ${seed.users.length} usuários...`);
  const loginResults = await mapWithConcurrency(seed.users, cfg.concurrency, async (u) => {
    const res = await http.login(u.username, seed.password);
    return res.ok ? { id: u.id, username: u.username, token: res.body.token } : null;
  });
  const users = loginResults.filter(Boolean);

  const connected = new Map(); // userId -> { socket, username, userId, instanceId, active }
  console.log(`[ce2] conectando ${users.length} usuários...`);
  await mapWithConcurrency(users, cfg.concurrency, (user) => new Promise((resolve) => {
    const socket = io(cfg.targetUrl, { auth: { token: user.token }, transports: ['websocket'], reconnection: false });
    const state = { socket, username: user.username, userId: user.id, instanceId: null, active: false };
    connected.set(user.id, state);
    socket.once('session', ({ instanceId }) => { state.instanceId = instanceId; resolve(); });
    setTimeout(resolve, 8000);
  }));
  console.log(`[ce2] conectados: ${[...connected.values()].filter((s) => s.instanceId).length}/${users.length}`);

  const userOrder = [...connected.keys()];

  const messagesCsv = createCsvWriter(`${outDir}/messages.csv`, [
    'step', 'activeCount', 'messageId', 'senderUsername', 'conversationId', 'conversationType',
    'senderInstanceId', 'sendAt', 'ackLatencyMs', 'ackOk', 'attempts', 'expectedRecipients',
  ]);
  const deliveriesCsv = createCsvWriter(`${outDir}/deliveries.csv`, ['step', 'messageId', 'recipientUsername', 'deliveryLatencyMs']);
  const stepsCsv = createCsvWriter(`${outDir}/steps.csv`, [
    'step', 'activeCount', 'durationMs', 'messagesSent', 'messagesOk', 'throughputPerSec', 'errorRate',
    'ackP50', 'ackP95', 'ackP99', 'deliveryP50', 'deliveryP95', 'deliveryP99', 'cpuAvgPercent', 'cpuMaxPercent',
  ]);
  const generatorCpuCsv = createCsvWriter(`${outDir}/generator-cpu.csv`, ['elapsedMs', 'step', 'cpuPercent']);

  const pendingDeliveries = new Map(); // clientMsgId -> { sendPerf, step }
  const perStepData = new Map(); // step -> { messages: [{ackLatencyMs, ackOk}], deliveries: [ms], cpu: [percent] }
  function stepBucket(step) {
    if (!perStepData.has(step)) perStepData.set(step, { messages: [], deliveries: [], cpu: [] });
    return perStepData.get(step);
  }

  let currentStep = 0;
  let running = true;

  for (const [userId, state] of connected) {
    state.socket.on('message:new', (message) => {
      const pending = pendingDeliveries.get(message.clientMsgId);
      if (!pending) return;
      if (message.senderId === userId) return;
      const deliveryLatencyMs = performance.now() - pending.sendPerf;
      deliveriesCsv.writeRow({ step: pending.step, messageId: message.clientMsgId, recipientUsername: state.username, deliveryLatencyMs: deliveryLatencyMs.toFixed(1) });
      stepBucket(pending.step).deliveries.push(deliveryLatencyMs);
    });
  }

  const t0 = performance.now();
  let lastCpuUsage = process.cpuUsage();
  let lastSampleTime = t0;
  const cpuTimer = setInterval(() => {
    const now = performance.now();
    const usage = process.cpuUsage(lastCpuUsage);
    const wallDeltaMs = now - lastSampleTime;
    const cpuMs = (usage.user + usage.system) / 1000;
    const cpuPercent = wallDeltaMs > 0 ? (cpuMs / wallDeltaMs) * 100 : 0;
    generatorCpuCsv.writeRow({ elapsedMs: (now - t0).toFixed(0), step: currentStep, cpuPercent: cpuPercent.toFixed(1) });
    if (currentStep > 0) stepBucket(currentStep).cpu.push(cpuPercent);
    lastCpuUsage = process.cpuUsage();
    lastSampleTime = now;
  }, 2000);

  function pickTarget(userId) {
    const bucket = conversationsByUser.get(userId);
    if (!bucket) return null;
    const wantGroup = Math.random() < cfg.groupRatio;
    let pool = wantGroup ? bucket.groups : bucket.privates;
    if (pool.length === 0) pool = wantGroup ? bucket.privates : bucket.groups;
    if (pool.length === 0) return null;
    const chosen = pool[Math.floor(Math.random() * pool.length)];
    return { conversationId: chosen.id, type: conversationTypeById.get(chosen.id), memberUserIds: chosen.memberUserIds };
  }

  async function sendOnce(state) {
    const target = pickTarget(state.userId);
    if (!target) return;

    const clientMsgId = randomUUID();
    const sendAt = new Date().toISOString();
    const sendPerf = performance.now();
    const expectedRecipients = target.memberUserIds.filter((id) => id !== state.userId && connected.has(id)).length;
    const stepAtSend = currentStep;

    pendingDeliveries.set(clientMsgId, { sendPerf, step: stepAtSend });

    let attempts = 0;
    let ack = null;
    while (attempts < cfg.maxSendAttempts) {
      attempts += 1;
      ack = await Promise.race([
        new Promise((resolve) => state.socket.emit('message:send', { conversationId: target.conversationId, content: `ce2 ${clientMsgId}`, clientMsgId }, resolve)),
        delay(cfg.ackTimeoutMs).then(() => null),
      ]);
      if (ack?.ok) break;
      await delay(300);
    }

    const ackLatencyMs = performance.now() - sendPerf;
    messagesCsv.writeRow({
      step: stepAtSend, activeCount: '', messageId: clientMsgId, senderUsername: state.username,
      conversationId: target.conversationId, conversationType: target.type, senderInstanceId: state.instanceId,
      sendAt, ackLatencyMs: ackLatencyMs.toFixed(1), ackOk: Boolean(ack?.ok), attempts, expectedRecipients,
    });
    stepBucket(stepAtSend).messages.push({ ackLatencyMs, ackOk: Boolean(ack?.ok) });
  }

  async function userLoop(userId) {
    const state = connected.get(userId);
    while (running) {
      if (!state.active) { await delay(200); continue; }
      await delay(cfg.minIntervalMs + Math.random() * (cfg.maxIntervalMs - cfg.minIntervalMs));
      if (running && state.active) await sendOnce(state);
    }
  }

  const loopPromises = userOrder.map((userId) => userLoop(userId));

  if (steps.length > 0) {
    userOrder.forEach((userId, k) => { connected.get(userId).active = k < steps[0]; });
    console.log(`[ce2] aquecimento (${steps[0]} ativos) por ${cfg.warmupMs}ms, não medido...`);
    await delay(cfg.warmupMs); // currentStep ainda é 0 aqui: essas mensagens caem no bucket 0, nunca lido no steps.csv
  }

  for (let i = 0; i < steps.length; i += 1) {
    const stepNumber = i + 1;
    const activeCount = steps[i];
    currentStep = stepNumber;
    userOrder.forEach((userId, k) => { connected.get(userId).active = k < activeCount; });

    console.log(`[ce2] degrau ${stepNumber}/${steps.length}: ${activeCount} usuário(s) ativo(s), por ${stepMs}ms...`);
    await delay(stepMs);
    await delay(settleMs); // deixa entregas tardias deste degrau assentarem antes de fechar as métricas

    const bucket = stepBucket(stepNumber);
    const okMsgs = bucket.messages.filter((m) => m.ackOk);
    const ackStats = summarizeLatencies(okMsgs.map((m) => m.ackLatencyMs));
    const deliveryStats = summarizeLatencies(bucket.deliveries);
    const throughputPerSec = okMsgs.length / (stepMs / 1000);
    const errorRate = bucket.messages.length > 0 ? (bucket.messages.length - okMsgs.length) / bucket.messages.length : 0;
    const cpuAvg = bucket.cpu.length > 0 ? bucket.cpu.reduce((a, b) => a + b, 0) / bucket.cpu.length : null;
    const cpuMax = bucket.cpu.length > 0 ? Math.max(...bucket.cpu) : null;

    stepsCsv.writeRow({
      step: stepNumber, activeCount, durationMs: stepMs,
      messagesSent: bucket.messages.length, messagesOk: okMsgs.length,
      throughputPerSec: throughputPerSec.toFixed(2), errorRate: errorRate.toFixed(4),
      ackP50: ackStats.p50?.toFixed(1) ?? '', ackP95: ackStats.p95?.toFixed(1) ?? '', ackP99: ackStats.p99?.toFixed(1) ?? '',
      deliveryP50: deliveryStats.p50?.toFixed(1) ?? '', deliveryP95: deliveryStats.p95?.toFixed(1) ?? '', deliveryP99: deliveryStats.p99?.toFixed(1) ?? '',
      cpuAvgPercent: cpuAvg?.toFixed(1) ?? '', cpuMaxPercent: cpuMax?.toFixed(1) ?? '',
    });
    console.log(
      `[ce2]   -> vazão=${throughputPerSec.toFixed(1)}/s  ackP95=${ackStats.p95?.toFixed(0) ?? '—'}ms  ` +
        `deliveryP95=${deliveryStats.p95?.toFixed(0) ?? '—'}ms  erro=${(errorRate * 100).toFixed(1)}%  cpuGerador(avg/max)=${cpuAvg?.toFixed(1) ?? '—'}%/${cpuMax?.toFixed(1) ?? '—'}%`,
    );
  }

  running = false;
  for (const [, state] of connected) state.active = false;
  await Promise.all(loopPromises);
  clearInterval(cpuTimer);
  await Promise.all([messagesCsv.close(), deliveriesCsv.close(), stepsCsv.close(), generatorCpuCsv.close()]);
  for (const [, state] of connected) state.socket.disconnect();

  return readCsv(`${outDir}/steps.csv`);
}

async function main() {
  const isCalibration = process.argv.includes('--calibrate');
  const argv = process.argv.slice(2).filter((a) => a !== '--calibrate');
  const cfg = parseArgs(argv, DEFAULTS);
  const seed = JSON.parse(readFileSync(cfg.seed, 'utf8'));
  const stepsList = parseIntList(cfg.steps);

  if (isCalibration) {
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const outDir = `results/ce2/calibration-${timestamp}`;
    console.log(`[ce2] === CALIBRAÇÃO (só 1 réplica) === saída: ${outDir}`);
    const rows = await runConfig({ replicaCount: 1, steps: stepsList, stepMs: cfg.stepMs, settleMs: cfg.settleMs, outDir, seed, cfg });
    console.log('\n[ce2] calibração concluída. Resumo por degrau:');
    for (const r of rows) {
      console.log(`  ativos=${r.activeCount}  vazão=${r.throughputPerSec}/s  ackP95=${r.ackP95}ms  deliveryP95=${r.deliveryP95}ms  erro=${r.errorRate}  cpuGerador(max)=${r.cpuMaxPercent}%`);
    }
    return;
  }

  const replicaCounts = parseIntList(cfg.replicaCounts);
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const baseOutDir = `results/ce2/${timestamp}`;
  mkdirSync(baseOutDir, { recursive: true });

  const resultsByReplicaCount = {};
  for (const n of replicaCounts) {
    const outDir = `${baseOutDir}/replicas-${n}`;
    console.log(`\n[ce2] ======== configuração: ${n} réplica(s) ========`);
    resultsByReplicaCount[n] = await runConfig({ replicaCount: n, steps: stepsList, stepMs: cfg.stepMs, settleMs: cfg.settleMs, outDir, seed, cfg });
  }

  // --- gráfico 1: p95 de latência de ENTREGA × carga, uma linha por configuração ---
  const colors = { 1: '#dc2626', 2: '#ea580c', 3: '#16a34a' };
  const series = replicaCounts.map((n) => ({
    name: `${n} réplica${n > 1 ? 's' : ''}`,
    color: colors[n] ?? '#2563eb',
    values: stepsList.map((activeCount) => {
      const row = resultsByReplicaCount[n].find((r) => Number(r.activeCount) === activeCount);
      return row && row.deliveryP95 !== '' ? Number(row.deliveryP95) : null;
    }),
  }));
  renderLineChart({
    title: 'CE-2 — latência de entrega p95 (ms) × carga (usuários ativos)',
    xLabels: stepsList,
    series,
    filePath: `${baseOutDir}/p95-latency-vs-load.png`,
    yLabel: 'ms',
  });

  // --- gráfico 2: vazão máxima por configuração ---
  const maxThroughputByReplicaCount = replicaCounts.map((n) =>
    Math.max(...resultsByReplicaCount[n].map((r) => Number(r.throughputPerSec))),
  );
  renderBarChart({
    title: 'CE-2 — vazão máxima (mensagens persistidas/s) por configuração',
    labels: replicaCounts.map((n) => `${n} réplica${n > 1 ? 's' : ''}`),
    values: maxThroughputByReplicaCount.map((v) => Number(v.toFixed(1))),
    filePath: `${baseOutDir}/max-throughput-by-config.png`,
    color: '#2563eb',
    yLabel: 'msgs/s',
  });

  // --- checagem das duas condições pedidas -------------------------------
  // Um "joelho" por primeiro cruzamento de 500ms é frágil: em carga baixa,
  // ruído (GC, checkpoint do WiredTiger, cold-start) cruza esse limiar sem
  // relação com saturação de verdade. O sinal confiável é comparar, no
  // degrau mais pesado em comum entre as configurações, se a latência
  // MELHORA com mais réplicas — e se a vazão máxima também cresce.
  const heaviestStep = stepsList[stepsList.length - 1];
  const p95AtHeaviestStep = {};
  for (const n of replicaCounts) {
    const row = resultsByReplicaCount[n].find((r) => Number(r.activeCount) === heaviestStep);
    p95AtHeaviestStep[n] = row ? Number(row.deliveryP95) : null;
  }
  const p95Values = replicaCounts.map((n) => p95AtHeaviestStep[n]);
  const allP95Found = p95Values.every((v) => v !== null && Number.isFinite(v));
  const latencyImprovesWithReplicas = allP95Found && p95Values.every((v, i) => i === 0 || v <= p95Values[i - 1]);
  const throughputGrowsWithReplicas = maxThroughputByReplicaCount.every((v, i) => i === 0 || v >= maxThroughputByReplicaCount[i - 1]);
  const curvesSeparate = latencyImprovesWithReplicas && throughputGrowsWithReplicas;

  const maxGeneratorCpu = Math.max(
    ...replicaCounts.flatMap((n) => resultsByReplicaCount[n].map((r) => Number(r.cpuMaxPercent) || 0)),
  );
  const generatorHasHeadroom = maxGeneratorCpu < 90;

  const summary = {
    estudo: 'CE-2 — Escalabilidade',
    pergunta: 'Adicionar servidores aumenta a capacidade?',
    outDir: baseOutDir,
    replicaCounts, steps: stepsList, stepMs: cfg.stepMs,
    maxThroughputByReplicaCount: Object.fromEntries(replicaCounts.map((n, i) => [n, maxThroughputByReplicaCount[i]])),
    deliveryP95AtHeaviestStep: p95AtHeaviestStep,
    heaviestStep,
    latencyImprovesWithReplicas,
    throughputGrowsWithReplicas,
    curvasSeSeparam: curvesSeparate,
    cpuMaximaDoGerador: maxGeneratorCpu,
    geradorTemFolga: generatorHasHeadroom,
    veredito: curvesSeparate && generatorHasHeadroom ? 'PRONTO' : 'REPETIR EM DUAS MÁQUINAS',
  };
  writeFileSync(`${baseOutDir}/ce2-summary.json`, JSON.stringify(summary, null, 2));

  console.log('\n=== CE-2 — checagem (§12.4) ===');
  console.log('Vazão máxima por configuração:', summary.maxThroughputByReplicaCount);
  console.log(`Latência de entrega p95 (ms) no degrau mais pesado (${heaviestStep} ativos) por configuração:`, p95AtHeaviestStep);
  console.log(`As curvas se separam na ordem esperada (1 < 2 < 3)? ${curvesSeparate ? 'SIM' : 'NÃO'}`);
  console.log(`CPU máxima do gerador em qualquer degrau/configuração: ${maxGeneratorCpu.toFixed(1)}% (${generatorHasHeadroom ? 'com folga' : 'SEM FOLGA — pode ter virado o gargalo'})`);
  console.log(`\nVeredito: ${summary.veredito}`);
  console.log(`\nGráficos: ${baseOutDir}/p95-latency-vs-load.png, ${baseOutDir}/max-throughput-by-config.png`);
  console.log(`Resultados completos em ${baseOutDir}/`);
}

main().catch((err) => {
  console.error('[ce2] FALHOU:', err);
  process.exit(1);
});
