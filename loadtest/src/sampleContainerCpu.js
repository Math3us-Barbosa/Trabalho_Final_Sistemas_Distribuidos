#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { parseArgs } from './cli.js';
import { createCsvWriter } from './csv.js';

/**
 * Amostra `docker stats` dos containers em intervalos regulares,
 * gravando num CSV — roda como processo SEPARADO do gerador de carga
 * (nunca importado por `run.js`), de propósito: `docker stats` com
 * `execFileSync` bloqueia o event loop de quem chama, e medir CPU não
 * pode ser a causa de uma distorção na própria coisa que está medindo.
 */
const DEFAULTS = {
  out: 'results/container-cpu.csv',
  intervalMs: 3000,
  durationMs: 180_000,
};

const CONTAINERS = ['auth-1', 'auth-2', 'chat-1', 'chat-2', 'chat-3', 'gateway', 'mongo-1', 'mongo-2', 'mongo-3', 'redis'];

function parsePercent(raw) {
  const n = Number(raw.replace('%', '').trim());
  return Number.isFinite(n) ? n : null;
}

async function main() {
  const config = parseArgs(process.argv.slice(2), DEFAULTS);
  const writer = createCsvWriter(config.out, ['elapsedMs', 'container', 'cpuPercent']);
  const startedAt = Date.now();

  while (Date.now() - startedAt < config.durationMs) {
    const tickStartedAt = Date.now();
    try {
      const output = execFileSync('docker', ['stats', '--no-stream', '--format', '{{.Name}}\t{{.CPUPerc}}', ...CONTAINERS], {
        encoding: 'utf8',
      });
      const elapsedMs = Date.now() - startedAt;
      for (const line of output.trim().split('\n')) {
        const [name, cpuStr] = line.split('\t');
        if (!name) continue;
        writer.writeRow({ elapsedMs, container: name, cpuPercent: parsePercent(cpuStr) });
      }
    } catch (err) {
      console.error('[sampleContainerCpu] amostra falhou (ignorada):', err.message);
    }

    const elapsedThisTick = Date.now() - tickStartedAt;
    await new Promise((resolve) => setTimeout(resolve, Math.max(0, config.intervalMs - elapsedThisTick)));
  }

  await writer.close();
  console.log(`[sampleContainerCpu] gravado em ${config.out}`);
}

main();
