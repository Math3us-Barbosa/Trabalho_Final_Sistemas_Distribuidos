import { Server } from 'socket.io';
import { verifyToken } from '../jwt.js';
import { createMessageSendHandler } from './messageSendHandler.js';

/**
 * Camada WebSocket (§4.2, §6.2, §6.3), sobre o mesmo `httpServer` do
 * Express — mesmo origin do REST (AD-03). Transporte restrito a
 * WebSocket puro (AD-06): sem fallback de long-polling, então não há
 * necessidade de sessão fixa no balanceador quando a fase seguinte
 * trouxer múltiplas réplicas.
 */
export function createSocketServer({ httpServer, jwtSecret, conversationService, messageService, instanceId }) {
  const io = new Server(httpServer, {
    transports: ['websocket'],
  });

  const handleMessageSend = createMessageSendHandler({
    conversationService,
    messageService,
    publish: (conversationId, message) => {
      io.to(`conv:${conversationId}`).emit('message:new', message);
    },
  });

  // Handshake autenticado por JWT (§6.2): token em `auth.token`, nunca
  // em query string (evita vazar o token em logs de acesso). Conexão
  // recusada se o token for inválido ou ausente.
  io.use((socket, next) => {
    const token = socket.handshake.auth?.token;
    if (typeof token !== 'string' || token.length === 0) {
      return next(new Error('unauthorized'));
    }
    try {
      const decoded = verifyToken(token, jwtSecret);
      socket.data.user = { id: decoded.sub, username: decoded.username };
      next();
    } catch {
      next(new Error('unauthorized'));
    }
  });

  io.on('connection', (socket) => {
    const { user } = socket.data;

    // Sala `user:<id>`: todos os sockets daquele usuário (várias abas,
    // várias instâncias) — usada para `conversation:new` e para o
    // `socketsJoin` de salas novas (§6.4).
    socket.join(`user:${user.id}`);

    // Sala `conv:<id>` de cada conversa do usuário (§6.2).
    conversationService
      .listForUser(user.id)
      .then((conversations) => {
        for (const conversation of conversations) {
          socket.join(`conv:${conversation.id}`);
        }
        // Evidência de balanceamento (§6.2, §4.2) — só depois das salas
        // estarem prontas, para o cliente já poder confiar na conexão.
        socket.emit('session', { userId: user.id, instanceId });
      })
      .catch((err) => {
        console.error(`falha ao entrar nas salas de conversa de ${user.id}:`, err);
        socket.emit('session', { userId: user.id, instanceId });
      });

    socket.on('message:send', async (payload, ack) => {
      const result = await handleMessageSend({ user, payload });
      if (typeof ack === 'function') {
        ack(result);
      }
    });
  });

  return io;
}
