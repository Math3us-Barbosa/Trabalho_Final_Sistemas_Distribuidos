#!/usr/bin/env node
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { parseArgs } from './cli.js';
import { readCsv } from './csvReader.js';
import { getUpstreamCounts, getGatewayLogLineCount } from './nginxLog.js';

/**
 * CE-1 — Balanceamento (§12.4): "A carga é distribuída de forma
 * eficaz?", sobre o cenário-base com 3 réplicas do chat e 2 do auth
 * (topologia padrão, SEM o override de CPU do CE-2).
 *
 * Reproduzível: reusa o mesmo seed entre execuções (semeia uma vez,
 * só na primeira vez), e cada execução grava em `results/ce1/<data>/`
 * — o `run.js`/`report.js` genéricos mais uma leitura focada nas três
 * evidências que o §12.4 pede para este estudo especificamente:
 * conexões ≈33/33/34 por instância do chat; logins divididos entre
 * auth-1/auth-2 (via log do Nginx — o login não devolve `instanceId`
 * no corpo, só o `/health`); taxa de entrega de 100% mesmo com
 * membros em instâncias diferentes (medido via entregas cross-instância).
 */
const LOADTEST_DIR = path.resolve(fileURLToPath(new URL('.', import.meta.url)), '../');
const REPO_ROOT = path.resolve(LOADTEST_DIR, '..');

const DEFAULTS = {
  seed: 'results/ce1/seed.json',
  regimeMs: 180_000, // cenário-base (§12.4): 3 min
  targetUrl: process.env.TARGET_URL ?? 'http://localhost',
};

const REQUIRED_SERVICES = ['auth-1', 'auth-2', 'chat-1', 'chat-2', 'chat-3', 'gateway'];
const CHAT_SERVICES = ['chat-1', 'chat-2', 'chat-3'];

function run(cmd, args) {
  console.log(`[ce1] $ ${cmd} ${args.join(' ')}`);
  execFileSync(cmd, args, { cwd: LOADTEST_DIR, stdio: 'inherit' });
}

function checkTopology() {
  const ps = execFileSync('docker', ['compose', 'ps', '--format', '{{.Name}} {{.Health}}'], { cwd: REPO_ROOT }).toString();

  for (const name of REQUIRED_SERVICES) {
    if (!ps.includes(name)) {
      throw new Error(
        `"${name}" não está no ar. Rode "docker compose up -d --build" (topologia base — SEM "-f compose.loadtest.yml", isso é do CE-2) antes do CE-1.`,
      );
    }
  }
  if (!ps.includes('healthy')) {
    throw new Error('nem todos os serviços parecem "healthy". Rode "docker compose ps" e confira antes de continuar.');
  }

  for (const name of CHAT_SERVICES) {
    const nanoCpus = execFileSync('docker', ['inspect', name, '--format', '{{.HostConfig.NanoCpus}}'], { cwd: REPO_ROOT })
      .toString()
      .trim();
    if (nanoCpus !== '0') {
      throw new Error(
        `"${name}" tem limite de CPU ativo (NanoCpus=${nanoCpus}) — isso é o compose.loadtest.yml do CE-2, não do CE-1. ` +
          `Suba de novo sem o override: "docker compose up -d --build" (sem "-f compose.loadtest.yml").`,
      );
    }
  }
}

async function main() {
  const config = parseArgs(process.argv.slice(2), DEFAULTS);

  console.log('[ce1] verificando topologia (3 réplicas do chat, 2 do auth, sem limite de CPU)...');
  checkTopology();
  console.log('[ce1] topologia OK.');

  if (!existsSync(config.seed)) {
    console.log(`[ce1] ${config.seed} não existe — semeando o cenário-base (100 usuários, 20 grupos, 50 privadas)...`);
    mkdirSync(path.dirname(config.seed), { recursive: true });
    run('node', ['src/seed.js', '--out', config.seed, '--target-url', config.targetUrl]);
  } else {
    console.log(`[ce1] reusando seed existente: ${config.seed} (mesmo cenário entre execuções, de propósito — reprodutibilidade).`);
  }

  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const outDir = `results/ce1/${timestamp}`;
  mkdirSync(outDir, { recursive: true });

  const runStartedAt = new Date().toISOString();
  // Posição no log do gateway ANTES de `run.js` começar — exato por
  // construção (log append-only, chamada síncrona), diferente de um
  // corte por horário (ver nginxLog.js: $time_local só tem resolução
  // de segundo, e os logins do seed e os do run podem cair no mesmo
  // segundo quando rodam em sequência rápida).
  const gatewayLogOffset = getGatewayLogLineCount();

  // Amostra CPU dos containers em processo À PARTE (nunca dentro do
  // gerador — ver sampleContainerCpu.js) durante toda a janela de
  // run.js (login+conexão+regime+verificação, com folga). Detached:
  // sobrevive independente do processo deste script.
  const cpuSamplerDurationMs = config.regimeMs + 30_000;
  const cpuSampler = spawn(
    'node',
    ['src/sampleContainerCpu.js', '--out', `${outDir}/container-cpu.csv`, '--duration-ms', String(cpuSamplerDurationMs)],
    { cwd: LOADTEST_DIR, detached: true, stdio: 'ignore' },
  );
  cpuSampler.unref();

  run('node', [
    'src/run.js',
    '--seed', config.seed,
    '--out-dir', outDir,
    '--regime-ms', String(config.regimeMs),
    '--target-url', config.targetUrl,
  ]);
  const runEndedAt = new Date().toISOString();

  run('node', ['src/report.js', '--run-dir', outDir]);

  // Pequena espera antes de ler o log do gateway: o driver de log do
  // Docker pode levar um instante para descarregar as últimas linhas
  // escritas. Sem isso, a contagem de login por instância pode ficar
  // ±1-2 abaixo do real (visto na prática) — irrelevante para a
  // conclusão (round-robin), mas evitável com uma espera barata.
  await new Promise((resolve) => setTimeout(resolve, 1500));

  // --- leitura focada nas evidências do CE-1 ----------------------------
  const connections = readCsv(`${outDir}/connections.csv`).filter((r) => r.ok === 'true');
  const messagesOk = readCsv(`${outDir}/messages.csv`).filter((r) => r.ackOk === 'true');
  const deliveries = readCsv(`${outDir}/deliveries.csv`);
  const verification = readCsv(`${outDir}/verification.csv`);

  const connectionsByInstance = {};
  for (const r of connections) connectionsByInstance[r.instanceId] = (connectionsByInstance[r.instanceId] ?? 0) + 1;

  const loginsByAuthInstance = getUpstreamCounts({ pathIncludes: '/api/auth/login', afterLine: gatewayLogOffset });

  const senderInstanceByMessageId = new Map(messagesOk.map((m) => [m.messageId, m.senderInstanceId]));
  let crossInstanceDeliveries = 0;
  for (const d of deliveries) {
    const senderInstance = senderInstanceByMessageId.get(d.messageId);
    if (senderInstance && d.recipientInstanceId && senderInstance !== d.recipientInstanceId) crossInstanceDeliveries += 1;
  }

  const totalExpected = messagesOk.reduce((sum, r) => sum + Number(r.expectedRecipients), 0);
  const deliveryRate = totalExpected > 0 ? deliveries.length / totalExpected : null;
  const mismatches = verification.filter((r) => r.match !== 'true');

  // --- CPU durante o regime: gerador (self) + containers ----------------
  function avgMax(values) {
    if (values.length === 0) return { avg: null, max: null };
    const avg = values.reduce((a, b) => a + b, 0) / values.length;
    return { avg: Number(avg.toFixed(1)), max: Math.max(...values) };
  }

  const generatorCpuRows = existsSync(`${outDir}/generator-cpu.csv`) ? readCsv(`${outDir}/generator-cpu.csv`) : [];
  const generatorCpu = avgMax(generatorCpuRows.map((r) => Number(r.cpuPercent)));

  const containerCpuRows = existsSync(`${outDir}/container-cpu.csv`) ? readCsv(`${outDir}/container-cpu.csv`) : [];
  const containerCpuByName = {};
  for (const name of [...new Set(containerCpuRows.map((r) => r.container))]) {
    containerCpuByName[name] = avgMax(
      containerCpuRows.filter((r) => r.container === name).map((r) => Number(r.cpuPercent)),
    );
  }

  const summary = {
    estudo: 'CE-1 — Balanceamento',
    pergunta: 'A carga é distribuída de forma eficaz?',
    outDir,
    seed: config.seed,
    regimeMs: config.regimeMs,
    runStartedAt,
    runEndedAt,
    connectionsByInstance,
    loginsByAuthInstance,
    deliveries: deliveries.length,
    deliveriesExpected: totalExpected,
    deliveryRate,
    crossInstanceDeliveries,
    crossInstanceDeliveryRate: deliveries.length > 0 ? crossInstanceDeliveries / deliveries.length : null,
    verificationMismatches: mismatches.length,
    generatorCpuPercent: generatorCpu,
    containerCpuPercentByName: containerCpuByName,
  };
  writeFileSync(`${outDir}/ce1-summary.json`, JSON.stringify(summary, null, 2));

  console.log('\n=== CE-1 — evidência (§12.4) ===');
  console.log('Conexões por instância do chat:', connectionsByInstance);
  console.log(
    'Logins por instância do auth (via log do Nginx):',
    loginsByAuthInstance ?? '(indisponível — docker não acessível)',
  );
  console.log(
    `Taxa de entrega: ${deliveryRate === null ? '—' : (deliveryRate * 100).toFixed(1) + '%'} (${deliveries.length}/${totalExpected})`,
  );
  console.log(
    `Entregas cross-instância (remetente ≠ destinatário): ${crossInstanceDeliveries}/${deliveries.length}` +
      (deliveries.length > 0 ? ` (${((crossInstanceDeliveries / deliveries.length) * 100).toFixed(1)}%)` : ''),
  );
  console.log(`Divergências na verificação (Mongo): ${mismatches.length}`);
  console.log(
    `CPU do gerador (self, durante o regime): avg=${generatorCpu.avg ?? '—'}% max=${generatorCpu.max ?? '—'}% (generator-cpu.csv)`,
  );
  console.log('CPU por container (avg/max, container-cpu.csv):', containerCpuByName);
  console.log(`\nResultados completos em ${outDir}/ (report.md, PNGs, ce1-summary.json)`);
}

main().catch((err) => {
  console.error('[ce1] FALHOU:', err.message);
  process.exit(1);
});
