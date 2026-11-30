import { verifyToken } from '../jwt.js';

/**
 * Middleware de JWT das rotas REST (§7.1, "todas com JWT"). A
 * identidade do usuário (`req.user`) vem sempre do token — nunca do
 * corpo da requisição (AD-04); é o que as rotas usam para checar
 * membership e para preencher `createdBy`/`senderId`.
 */
export function authenticate(secret) {
  return (req, res, next) => {
    const header = req.headers.authorization ?? '';
    const [scheme, token] = header.split(' ');

    if (scheme !== 'Bearer' || !token) {
      return res.status(401).json({ error: 'cabeçalho Authorization ausente ou inválido' });
    }

    try {
      const decoded = verifyToken(token, secret);
      req.user = { id: decoded.sub, username: decoded.username };
      next();
    } catch {
      return res.status(401).json({ error: 'token inválido ou expirado' });
    }
  };
}
