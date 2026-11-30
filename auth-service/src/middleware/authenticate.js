import { verifyToken } from '../jwt.js';

/**
 * Middleware de autenticação JWT das rotas públicas (§7.1). A
 * identidade do usuário autenticado fica em `req.user` — nunca lida do
 * corpo da requisição (mesma regra que o chat-service aplica ao
 * remetente de mensagens, AD-04).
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
