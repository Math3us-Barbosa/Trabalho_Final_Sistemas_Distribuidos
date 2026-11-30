import jwt from 'jsonwebtoken';

const ALGORITHM = 'HS256';

/**
 * Emite o JWT do login (AD-04): assinado HS256, `sub` = userId,
 * `username` no payload, expiração configurável (padrão 24h).
 */
export function signToken({ id, username }, { secret, expiresIn }) {
  return jwt.sign({ username }, secret, {
    subject: id,
    expiresIn,
    algorithm: ALGORITHM,
  });
}

/**
 * Verifica assinatura e expiração. Lança se o token for inválido,
 * adulterado ou expirado — quem chama decide o que fazer com isso
 * (middleware de autenticação responde 401).
 */
export function verifyToken(token, secret) {
  return jwt.verify(token, secret, { algorithms: [ALGORITHM] });
}
