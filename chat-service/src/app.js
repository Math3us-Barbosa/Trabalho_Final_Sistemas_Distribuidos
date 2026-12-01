import express from 'express';
import { createChatRouter } from './routes/chatRoutes.js';

/**
 * Monta o app por injeção de dependências. `conversationService` e
 * `messageService` entram de fora (construídos em server.js) para
 * serem as MESMAS instâncias usadas pelo servidor Socket.IO
 * (src/realtime/socketServer.js) — precisa ser um único estado de
 * negócio compartilhado entre REST e WebSocket, não duas cópias.
 */
export function createApp({
  conversationService,
  messageService,
  jwtSecret,
  mongoStatusFn = async () => 'unknown',
  redisStatusFn = async () => 'unknown',
  instanceId,
}) {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json());

  app.use(
    '/api/chat',
    createChatRouter({ conversationService, messageService, jwtSecret, mongoStatusFn, redisStatusFn, instanceId }),
  );

  app.use((err, req, res, _next) => {
    const statusCode = err.statusCode ?? 500;
    if (statusCode === 500) {
      console.error(err);
    }
    res.status(statusCode).json({ error: err.message ?? 'erro interno' });
  });

  return app;
}
