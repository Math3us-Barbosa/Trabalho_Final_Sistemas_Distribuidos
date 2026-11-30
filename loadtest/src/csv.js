import { createWriteStream } from 'node:fs';

function escapeCsvValue(value) {
  if (value === null || value === undefined) return '';
  const str = String(value);
  return /[",\n]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
}

/**
 * Escritor de CSV incremental (uma linha por vez, streaming) — os
 * runs completos geram decenas de milhares de linhas (mensagens x
 * destinatários), não cabe montar tudo em memória antes de escrever.
 */
export function createCsvWriter(filePath, columns) {
  const stream = createWriteStream(filePath);
  stream.write(columns.join(',') + '\n');

  return {
    writeRow(row) {
      stream.write(columns.map((col) => escapeCsvValue(row[col])).join(',') + '\n');
    },
    async close() {
      await new Promise((resolve) => stream.end(resolve));
    },
  };
}
