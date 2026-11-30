/**
 * Protege o endpoint interno (`/internal/users/batch`, §4.1) com o
 * segredo compartilhado `X-Internal-Token` — defesa em profundidade,
 * já que o gateway nem expõe `/internal/*` (§4.3). Comparação em
 * tempo constante para não abrir um canal lateral de timing sobre um
 * segredo comparado byte a byte.
 */
import { timingSafeEqual } from 'node:crypto';

function safeEquals(a, b) {
  const bufferA = Buffer.from(a);
  const bufferB = Buffer.from(b);
  if (bufferA.length !== bufferB.length) return false;
  return timingSafeEqual(bufferA, bufferB);
}

export function internalAuth(expectedToken) {
  return (req, res, next) => {
    const token = req.headers['x-internal-token'];
    if (typeof token !== 'string' || !safeEquals(token, expectedToken)) {
      return res.status(401).json({ error: 'X-Internal-Token ausente ou inválido' });
    }
    next();
  };
}
