import { UpstreamUnavailableError } from '../errors.js';

/** Fisher-Yates. Produção usa isso; os testes injetam `shuffle: (xs) => xs` para ordem determinística. */
function defaultShuffle(items) {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

/**
 * Cliente da chamada interna chat -> auth (§4.2, §7.1): resolve
 * userId -> {id, username} em lote, direto às réplicas na rede do
 * Compose, sem passar pelo gateway. Tenta as réplicas em ordem
 * aleatória, timeout de 2s por tentativa, e faz failover para a
 * próxima em caso de erro ou timeout — não depende de uma réplica
 * específica nem do Nginx (AD-10 em §10, matriz de falhas).
 */
export function createAuthInternalClient({
  baseUrls,
  internalToken,
  timeoutMs = 2000,
  fetchImpl = fetch,
  shuffle = defaultShuffle,
}) {
  async function batchUsers(ids) {
    if (ids.length === 0) return [];

    const order = shuffle(baseUrls);
    const errors = [];

    for (const baseUrl of order) {
      const controller = new AbortController();
      const timeoutHandle = setTimeout(() => controller.abort(), timeoutMs);

      try {
        const response = await fetchImpl(`${baseUrl}/internal/users/batch`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Internal-Token': internalToken,
          },
          body: JSON.stringify({ ids }),
          signal: controller.signal,
        });

        if (!response.ok) {
          throw new Error(`${baseUrl} respondeu HTTP ${response.status}`);
        }

        return await response.json();
      } catch (err) {
        errors.push(`${baseUrl}: ${err.message}`);
        continue; // falha ou timeout nesta réplica: tenta a próxima
      } finally {
        clearTimeout(timeoutHandle);
      }
    }

    throw new UpstreamUnavailableError(
      `nenhuma réplica de auth respondeu em /internal/users/batch (${errors.join('; ')})`,
    );
  }

  return { batchUsers };
}
