import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const REPO_ROOT = path.resolve(fileURLToPath(new URL('.', import.meta.url)), '../../');
const SERVICES = ['auth-1', 'auth-2', 'chat-1', 'chat-2', 'chat-3'];

function buildIpToNameMap() {
  const ipToName = {};
  for (const name of SERVICES) {
    // "chat-net" tem hífen: acesso direto por campo (`.chat-net.`) é
    // inválido no parser de template do Go (lido como subtração) —
    // precisa da função `index`.
    const ip = execFileSync(
      'docker',
      ['inspect', name, '--format', '{{(index .NetworkSettings.Networks "chat-net").IPAddress}}'],
      { cwd: REPO_ROOT, stdio: ['ignore', 'pipe', 'ignore'] },
    )
      .toString()
      .trim();
    if (ip) ipToName[ip] = name;
  }
  return ipToName;
}

function fetchGatewayLogLines() {
  const logs = execFileSync('docker', ['compose', 'logs', 'gateway', '--no-color'], {
    cwd: REPO_ROOT,
    stdio: ['ignore', 'pipe', 'ignore'],
    maxBuffer: 1024 * 1024 * 64,
  }).toString();
  const lines = logs.split('\n');
  // `docker compose logs` sempre termina com "\n", então o split cria
  // um elemento vazio artificial no final — não é uma linha real.
  // Descartá-lo aqui evita um off-by-one: sem isso, `getGatewayLogLineCount`
  // contaria esse artefato como se fosse a última linha de verdade, e a
  // primeira linha nova de cada leitura seguinte (que toma o lugar dele)
  // seria pulada por engano em `getUpstreamCounts`.
  if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
  return lines;
}

/**
 * Número de linhas do log do `gateway` agora — tirar essa "foto" antes
 * de uma fase e passar como `afterLine` para `getUpstreamCounts` isola
 * só as requisições feitas DEPOIS daquele ponto, sem depender de
 * relógio (ver `getUpstreamCounts` para o porquê). `null` se o Docker
 * não estiver acessível.
 */
export function getGatewayLogLineCount() {
  try {
    return fetchGatewayLogLines().length;
  } catch {
    return null;
  }
}

/**
 * Cruzamento best-effort com `$upstream_addr` do log do Nginx (§12.4) —
 * só funciona quando o gerador roda na MESMA máquina do Compose (tem
 * acesso ao `docker`); ao rodar de outra máquina (AD-12), isto não
 * está disponível, e a distribuição por instância já medida via
 * `session`/`senderInstanceId` (auto-instrumentada) continua valendo.
 *
 * `pathIncludes` filtra por um trecho do caminho da requisição (ex.:
 * "/api/auth/login" — o único jeito de saber qual réplica de auth
 * atendeu um login, já que a resposta do login não carrega
 * `instanceId`, diferente do `/health`).
 *
 * `afterLine` isola as linhas de UMA fase específica por **posição**
 * no log (não por timestamp): `$time_local` só tem resolução de
 * segundo, e quando duas fases próximas (ex.: os logins do `seed` e os
 * do `run` logo em seguida) acontecem dentro do mesmo segundo, uma
 * janela por horário mistura as duas. Tirar a contagem de linhas ANTES
 * de uma fase começar (`getGatewayLogLineCount`) e usá-la aqui é exato,
 * porque o log é append-only e as chamadas são síncronas.
 */
export function getUpstreamCounts({ pathIncludes, afterLine } = {}) {
  try {
    const ipToName = buildIpToNameMap();
    const lines = fetchGatewayLogLines();
    const relevantLines = afterLine !== undefined && afterLine !== null ? lines.slice(afterLine) : lines;

    const lineRegex = /"(\S+) (\S+)[^"]*" \d+ \d+ "[^"]*" "[^"]*" upstream=(\S+) rt=/;

    const counts = {};
    for (const line of relevantLines) {
      const match = line.match(lineRegex);
      if (!match) continue;
      const [, , reqPath, upstreamField] = match;

      if (pathIncludes && !reqPath.includes(pathIncludes)) continue;

      // Com proxy_next_upstream, $upstream_addr pode listar vários
      // endereços separados por vírgula (tentativas) — o último é
      // quem efetivamente respondeu.
      const lastUpstream = upstreamField.split(',').pop().trim();
      const ip = lastUpstream.split(':')[0];
      if (ip === '-') continue;

      const name = ipToName[ip] ?? ip;
      counts[name] = (counts[name] ?? 0) + 1;
    }
    return counts;
  } catch {
    return null; // docker indisponível (ex.: gerador rodando em outra máquina) — best-effort mesmo.
  }
}

/** Compatibilidade com report.js: todas as requisições já registradas, sem filtro. */
export function getUpstreamRequestCountsByInstance() {
  return getUpstreamCounts({});
}
