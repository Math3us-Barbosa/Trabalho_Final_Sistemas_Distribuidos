import { readFileSync } from 'node:fs';

/**
 * Parser de CSV completo, ciente de aspas durante o arquivo inteiro —
 * não por linha. Um campo entre aspas pode conter vírgula **e quebra
 * de linha de verdade** (ex.: a mensagem de erro de um `JSON.parse`
 * mal-sucedido traz um trecho literal do corpo da resposta, que pode
 * ter `\n`) — dividir o arquivo por `\n` antes de parsear quebraria
 * essa linha em várias, deslocando todas as colunas daí em diante.
 * Bug real encontrado rodando o CE-3 (auth-login-kill): uma página de
 * erro HTML do Nginx, capturada na mensagem de erro, tinha `\n` de
 * verdade, e corrompia a leitura de todas as linhas seguintes.
 */
export function readCsv(filePath) {
  const content = readFileSync(filePath, 'utf8');
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < content.length; i += 1) {
    const char = content[i];

    if (inQuotes) {
      if (char === '"' && content[i + 1] === '"') {
        field += '"';
        i += 1;
      } else if (char === '"') {
        inQuotes = false;
      } else {
        field += char;
      }
      continue;
    }

    if (char === '"') {
      inQuotes = true;
    } else if (char === ',') {
      row.push(field);
      field = '';
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && content[i + 1] === '\n') i += 1; // CRLF
      row.push(field);
      field = '';
      if (row.length > 1 || row[0] !== '') rows.push(row); // ignora linhas em branco
      row = [];
    } else {
      field += char;
    }
  }
  if (field !== '' || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  if (rows.length === 0) return [];
  const columns = rows[0];
  return rows.slice(1).map((values) => Object.fromEntries(columns.map((col, i) => [col, values[i]])));
}
