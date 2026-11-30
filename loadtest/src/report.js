#!/usr/bin/env node
import { readdirSync, statSync, writeFileSync, existsSync } from 'node:fs';
import { parseArgs } from './cli.js';
import { readCsv } from './csvReader.js';
import { summarizeLatencies } from './stats.js';
import { renderBarChart, renderHistogram } from './charts.js';
import { getUpstreamRequestCountsByInstance } from './nginxLog.js';

/**
 * Lê os CSVs de um run (`run.js`) e produz tabelas (texto/Markdown) +
 * gráficos PNG (§4.4: "report: gera tabelas e gráficos"). Script
 * separado do `run`, de propósito (AD-12) — a geração de carga não
 * deve competir por CPU com o processamento de métricas.
 */
const DEFAULTS = { runDir: '' };

function latestRunDir() {
  if (!existsSync('results')) return null;
  const candidates = readdirSync('results')
    .filter((name) => name.startsWith('run-'))
    .map((name) => ({ name, mtime: statSync(`results/${name}`).mtimeMs }))
    .sort((a, b) => b.mtime - a.mtime);
  return candidates.length > 0 ? `results/${candidates[0].name}` : null;
}

function countBy(rows, key) {
  const counts = {};
  for (const row of rows) counts[row[key]] = (counts[row[key]] ?? 0) + 1;
  return counts;
}

function fmt(value, digits = 1) {
  return value === null || value === undefined ? '—' : Number(value).toFixed(digits);
}

function latencyRow(label, summary) {
  return `| ${label} | ${summary.count} | ${fmt(summary.p50)} | ${fmt(summary.p95)} | ${fmt(summary.p99)} | ${fmt(summary.min)} | ${fmt(summary.max)} |`;
}

async function main() {
  const config = parseArgs(process.argv.slice(2), DEFAULTS);
  const runDir = config.runDir || latestRunDir();
  if (!runDir || !existsSync(runDir)) {
    throw new Error('nenhum --run-dir informado e nenhum results/run-* encontrado. Rode `npm run run` antes.');
  }
  console.log(`[report] lendo ${runDir}...`);

  const logins = readCsv(`${runDir}/logins.csv`);
  const connections = readCsv(`${runDir}/connections.csv`);
  const messages = readCsv(`${runDir}/messages.csv`);
  const deliveries = readCsv(`${runDir}/deliveries.csv`);
  const verification = readCsv(`${runDir}/verification.csv`);

  // --- estatísticas -------------------------------------------------------
  const loginOk = logins.filter((r) => r.ok === 'true');
  const loginStats = summarizeLatencies(loginOk.map((r) => Number(r.latencyMs)));
  const loginSuccessRate = logins.length ? loginOk.length / logins.length : 0;

  const connOk = connections.filter((r) => r.ok === 'true');
  const connStats = summarizeLatencies(connOk.map((r) => Number(r.latencyMs)));
  const connSuccessRate = connections.length ? connOk.length / connections.length : 0;
  const connByInstance = countBy(connOk, 'instanceId');

  const msgOk = messages.filter((r) => r.ackOk === 'true');
  const ackStats = summarizeLatencies(msgOk.map((r) => Number(r.ackLatencyMs)));
  const errorRate = messages.length ? (messages.length - msgOk.length) / messages.length : 0;
  const msgByInstance = countBy(msgOk, 'senderInstanceId');
  const msgByType = countBy(msgOk, 'conversationType');

  const deliveryStats = summarizeLatencies(deliveries.map((r) => Number(r.deliveryLatencyMs)));
  const totalExpected = msgOk.reduce((sum, r) => sum + Number(r.expectedRecipients), 0);
  const deliveryRate = totalExpected > 0 ? deliveries.length / totalExpected : null;

  const sendTimes = messages.map((r) => new Date(r.sendAt).getTime()).filter(Number.isFinite);
  const regimeDurationSec = sendTimes.length > 1 ? (Math.max(...sendTimes) - Math.min(...sendTimes)) / 1000 : null;
  const persistedThroughput = regimeDurationSec ? msgOk.length / regimeDurationSec : null;
  const deliveryThroughput = regimeDurationSec ? deliveries.length / regimeDurationSec : null;

  const mismatches = verification.filter((r) => r.match !== 'true');

  // --- gráficos -------------------------------------------------------------
  renderHistogram({
    title: 'Latência de entrega (ms) — envio → recebimento no destinatário',
    values: deliveries.map((r) => Number(r.deliveryLatencyMs)),
    filePath: `${runDir}/delivery-latency-histogram.png`,
    color: '#2563eb',
  });

  renderHistogram({
    title: 'Latência de ack (ms) — message:send',
    values: msgOk.map((r) => Number(r.ackLatencyMs)),
    filePath: `${runDir}/ack-latency-histogram.png`,
    color: '#7c3aed',
  });

  const instanceLabels = Object.keys(connByInstance).sort();
  renderBarChart({
    title: 'Conexões WebSocket por instância (session, §6.2)',
    labels: instanceLabels,
    values: instanceLabels.map((l) => connByInstance[l]),
    filePath: `${runDir}/connections-by-instance.png`,
    color: '#16a34a',
    yLabel: 'conexões',
  });

  const msgInstanceLabels = Object.keys(msgByInstance).sort();
  renderBarChart({
    title: 'Mensagens persistidas por instância (balanceamento, CE-1)',
    labels: msgInstanceLabels,
    values: msgInstanceLabels.map((l) => msgByInstance[l]),
    filePath: `${runDir}/messages-by-instance.png`,
    color: '#ea580c',
    yLabel: 'mensagens',
  });

  const upstreamCounts = getUpstreamRequestCountsByInstance();
  if (upstreamCounts) {
    const labels = Object.keys(upstreamCounts).sort();
    renderBarChart({
      title: 'Requisições HTTP por instância ($upstream_addr do Nginx)',
      labels,
      values: labels.map((l) => upstreamCounts[l]),
      filePath: `${runDir}/requests-by-instance-nginx.png`,
      color: '#0891b2',
      yLabel: 'requisições',
    });
  }

  // --- relatório em Markdown -------------------------------------------------
  const lines = [];
  lines.push(`# Relatório de carga — ${runDir}`);
  lines.push('');
  lines.push(`Gerado em ${new Date().toISOString()}.`);
  lines.push('');

  lines.push('## Login');
  lines.push(`- Taxa de sucesso: ${(loginSuccessRate * 100).toFixed(1)}% (${loginOk.length}/${logins.length})`);
  lines.push('');
  lines.push('| Métrica | n | p50 | p95 | p99 | min | max |');
  lines.push('|---|---|---|---|---|---|---|');
  lines.push(latencyRow('Login (ms)', loginStats));
  lines.push('');

  lines.push('## Conexão WebSocket (§6.2)');
  lines.push(`- Taxa de sucesso de conexão: ${(connSuccessRate * 100).toFixed(1)}% (${connOk.length}/${connections.length})`);
  lines.push('');
  lines.push('| Métrica | n | p50 | p95 | p99 | min | max |');
  lines.push('|---|---|---|---|---|---|---|');
  lines.push(latencyRow('Conexão (ms)', connStats));
  lines.push('');
  lines.push('### Distribuição de conexões por instância (gráfico: connections-by-instance.png)');
  lines.push('');
  lines.push('| Instância | Conexões |');
  lines.push('|---|---|');
  for (const [name, count] of Object.entries(connByInstance).sort()) lines.push(`| ${name} | ${count} |`);
  lines.push('');

  lines.push('## Envio e entrega de mensagens (§8, §12.4)');
  lines.push(`- Taxa de erro no envio: ${(errorRate * 100).toFixed(2)}% (${messages.length - msgOk.length}/${messages.length})`);
  lines.push(`- Taxa de entrega (entregas recebidas ÷ esperadas): ${deliveryRate === null ? '—' : (deliveryRate * 100).toFixed(1) + '%'} (${deliveries.length}/${totalExpected})`);
  lines.push(`- Vazão — mensagens persistidas/s: ${fmt(persistedThroughput, 2)} | entregas/s: ${fmt(deliveryThroughput, 2)}`);
  lines.push(`- Mensagens por tipo de conversa: ${Object.entries(msgByType).map(([t, c]) => `${t}=${c}`).join(', ')}`);
  lines.push('');
  lines.push('| Métrica | n | p50 | p95 | p99 | min | max |');
  lines.push('|---|---|---|---|---|---|---|');
  lines.push(latencyRow('Ack (ms)', ackStats));
  lines.push(latencyRow('Entrega (ms)', deliveryStats));
  lines.push('');
  lines.push('Gráficos: `ack-latency-histogram.png`, `delivery-latency-histogram.png`, `messages-by-instance.png`.');
  lines.push('');

  if (upstreamCounts) {
    lines.push('### Requisições HTTP por instância (cruzamento com o log do Nginx, melhor esforço)');
    lines.push('');
    lines.push('| Instância | Requisições |');
    lines.push('|---|---|');
    for (const [name, count] of Object.entries(upstreamCounts).sort()) lines.push(`| ${name} | ${count} |`);
    lines.push('');
    lines.push('Gráfico: `requests-by-instance-nginx.png`.');
  } else {
    lines.push('### Requisições HTTP por instância');
    lines.push('');
    lines.push('_Não disponível — requer Docker local com o Compose de pé na mesma máquina do gerador. Ao rodar de outra máquina (AD-12), use a distribuição por instância medida acima (auto-instrumentada, sempre disponível)._');
  }
  lines.push('');

  lines.push('## Verificação final (contagem persistida no MongoDB, via REST)');
  lines.push(`- Conversas verificadas: ${verification.length} | divergências: ${mismatches.length}`);
  lines.push('');
  if (mismatches.length > 0) {
    lines.push('| Conversa | Tipo | Esperado | No Mongo |');
    lines.push('|---|---|---|---|');
    for (const r of mismatches) lines.push(`| ${r.conversationId} | ${r.conversationType} | ${r.expectedCount} | ${r.actualCountInMongo} |`);
  } else {
    lines.push('Nenhuma divergência: toda mensagem com ack positivo foi encontrada no histórico via REST.');
  }
  lines.push('');

  const reportPath = `${runDir}/report.md`;
  writeFileSync(reportPath, lines.join('\n'));
  console.log(`[report] gravado em ${reportPath}`);
  console.log('');
  console.log(lines.join('\n'));
}

main().catch((err) => {
  console.error('[report] FALHOU:', err.message);
  process.exit(1);
});
