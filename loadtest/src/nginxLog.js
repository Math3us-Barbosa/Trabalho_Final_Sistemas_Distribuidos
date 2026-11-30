import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const REPO_ROOT = path.resolve(fileURLToPath(new URL('.', import.meta.url)), '../../');
const SERVICES = ['auth-1', 'auth-2', 'chat-1', 'chat-2', 'chat-3'];

/**
 * Cruzamento best-effort com `$upstream_addr` do log do Nginx (§12.4) —
 * só funciona quando o gerador roda na MESMA máquina do Compose (tem
 * acesso ao `docker`); ao rodar de outra máquina (AD-12), isto não
 * está disponível, e a distribuição por instância já medida via
 * `session`/`senderInstanceId` (auto-instrumentada) continua valendo.
 */
export function getUpstreamRequestCountsByInstance() {
  try {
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

    const logs = execFileSync('docker', ['compose', 'logs', 'gateway', '--no-color'], {
      cwd: REPO_ROOT,
      stdio: ['ignore', 'pipe', 'ignore'],
      maxBuffer: 1024 * 1024 * 64,
    }).toString();

    const counts = {};
    const upstreamRegex = /upstream=(\d+\.\d+\.\d+\.\d+):\d+/g;
    for (const match of logs.matchAll(upstreamRegex)) {
      const ip = match[1];
      const name = ipToName[ip] ?? ip;
      counts[name] = (counts[name] ?? 0) + 1;
    }
    return counts;
  } catch {
    return null; // docker indisponível (ex.: gerador rodando em outra máquina) — best-effort mesmo.
  }
}
