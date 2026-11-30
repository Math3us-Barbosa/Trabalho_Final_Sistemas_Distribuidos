import { createCanvas } from '@napi-rs/canvas';
import { writeFileSync } from 'node:fs';

const WIDTH = 900;
const HEIGHT = 500;
const MARGIN = { top: 60, right: 40, bottom: 90, left: 70 };
const PLOT_WIDTH = WIDTH - MARGIN.left - MARGIN.right;
const PLOT_HEIGHT = HEIGHT - MARGIN.top - MARGIN.bottom;

function baseCanvas(title) {
  const canvas = createCanvas(WIDTH, HEIGHT);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  ctx.fillStyle = '#1a1d23';
  ctx.font = 'bold 18px sans-serif';
  ctx.fillText(title, MARGIN.left, 32);
  return { canvas, ctx };
}

function drawAxes(ctx, maxValue) {
  ctx.strokeStyle = '#d1d5db';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(MARGIN.left, MARGIN.top);
  ctx.lineTo(MARGIN.left, MARGIN.top + PLOT_HEIGHT);
  ctx.lineTo(MARGIN.left + PLOT_WIDTH, MARGIN.top + PLOT_HEIGHT);
  ctx.stroke();

  ctx.fillStyle = '#6b7280';
  ctx.font = '11px sans-serif';
  const ticks = 5;
  for (let i = 0; i <= ticks; i += 1) {
    const value = (maxValue / ticks) * i;
    const y = MARGIN.top + PLOT_HEIGHT - (value / maxValue) * PLOT_HEIGHT;
    ctx.fillText(value.toFixed(0), 10, y + 4);
    ctx.strokeStyle = '#f0f1f3';
    ctx.beginPath();
    ctx.moveTo(MARGIN.left, y);
    ctx.lineTo(MARGIN.left + PLOT_WIDTH, y);
    ctx.stroke();
  }
}

/** Gráfico de barras genérico: uma barra por `labels[i]`/`values[i]`. */
export function renderBarChart({ title, labels, values, filePath, color = '#2563eb', yLabel = '' }) {
  const { canvas, ctx } = baseCanvas(title);
  const maxValue = Math.max(1, ...values) * 1.15;
  drawAxes(ctx, maxValue);

  const barGap = 10;
  const barWidth = Math.max(8, PLOT_WIDTH / values.length - barGap);

  values.forEach((value, i) => {
    const barHeight = (value / maxValue) * PLOT_HEIGHT;
    const x = MARGIN.left + i * (barWidth + barGap) + barGap / 2;
    const y = MARGIN.top + PLOT_HEIGHT - barHeight;

    ctx.fillStyle = color;
    ctx.fillRect(x, y, barWidth, barHeight);

    ctx.fillStyle = '#1a1d23';
    ctx.font = '11px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(String(value), x + barWidth / 2, y - 6);

    ctx.save();
    ctx.translate(x + barWidth / 2, MARGIN.top + PLOT_HEIGHT + 14);
    ctx.rotate(labels.length > 8 ? -Math.PI / 4 : 0);
    ctx.textAlign = labels.length > 8 ? 'right' : 'center';
    ctx.fillText(String(labels[i]), 0, 0);
    ctx.restore();
  });

  if (yLabel) {
    ctx.save();
    ctx.translate(16, MARGIN.top + PLOT_HEIGHT / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.textAlign = 'center';
    ctx.fillStyle = '#6b7280';
    ctx.font = '12px sans-serif';
    ctx.fillText(yLabel, 0, 0);
    ctx.restore();
  }

  ctx.textAlign = 'left';
  writeFileSync(filePath, canvas.toBuffer('image/png'));
}

/** Histograma: divide `values` em `bucketCount` faixas entre min e max. */
export function renderHistogram({ title, values, filePath, bucketCount = 12, color = '#2563eb', xLabel = '' }) {
  if (values.length === 0) {
    renderBarChart({ title: `${title} (sem dados)`, labels: ['—'], values: [0], filePath, color });
    return;
  }

  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const bucketSize = span / bucketCount;

  const counts = new Array(bucketCount).fill(0);
  for (const value of values) {
    const index = Math.min(bucketCount - 1, Math.floor((value - min) / bucketSize));
    counts[index] += 1;
  }

  const labels = counts.map((_, i) => Math.round(min + i * bucketSize));
  renderBarChart({ title, labels, values: counts, filePath, color, yLabel: 'contagem' });
  void xLabel; // os rótulos do eixo X já mostram o início de cada faixa (ms)
}
