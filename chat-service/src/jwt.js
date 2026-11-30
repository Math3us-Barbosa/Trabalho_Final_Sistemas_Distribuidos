import jwt from 'jsonwebtoken';

const ALGORITHM = 'HS256';

/**
 * O chat-service nunca emite token, só valida (AD-04): o segredo é
 * compartilhado com o auth-service por variável de ambiente, e a
 * verificação é sempre local — nenhuma chamada de rede ao auth no
 * caminho de autenticação.
 */
export function verifyToken(token, secret) {
  return jwt.verify(token, secret, { algorithms: [ALGORITHM] });
}
