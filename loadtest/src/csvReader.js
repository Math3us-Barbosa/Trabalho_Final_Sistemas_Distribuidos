import { readFileSync } from 'node:fs';

/** Parser de uma linha CSV, compatível com o quoting de csv.js. */
function parseLine(line) {
  const fields = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    if (inQuotes) {
      if (char === '"' && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else if (char === '"') {
        inQuotes = false;
      } else {
        current += char;
      }
    } else if (char === '"') {
      inQuotes = true;
    } else if (char === ',') {
      fields.push(current);
      current = '';
    } else {
      current += char;
    }
  }
  fields.push(current);
  return fields;
}

/** Lê um CSV gerado por csv.js e devolve um array de objetos. */
export function readCsv(filePath) {
  const content = readFileSync(filePath, 'utf8');
  const lines = content.split('\n').filter((line) => line.length > 0);
  if (lines.length === 0) return [];

  const columns = parseLine(lines[0]);
  return lines.slice(1).map((line) => {
    const values = parseLine(line);
    return Object.fromEntries(columns.map((col, i) => [col, values[i]]));
  });
}
