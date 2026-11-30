import http from 'node:http';
import mongoose from 'mongoose';
import { loadConfig } from './config.js';
import { connectToMongo, mongoConnectionStatus } from './db.js';
import { createConversationRepository } from './repositories/conversationRepository.js';
import { createMessageRepository } from './repositories/messageRepository.js';
import { createAuthInternalClient } from './services/authInternalClient.js';
import { createConversationService } from './services/conversationService.js';
import { createMessageService } from './services/messageService.js';
import { createRealtimeNotifier } from './realtime/notifier.js';
import { createSocketServer } from './realtime/socketServer.js';
import { attachRedisAdapter } from './realtime/redisAdapter.js';
import { createApp } from './app.js';

const config = loadConfig();

await connectToMongo(config.mongoUrl);

const conversationRepository = createConversationRepository();
const messageRepository = createMessageRepository();
const authInternalClient = createAuthInternalClient({
  baseUrls: config.authInternalUrls,
  internalToken: config.internalToken,
  timeoutMs: config.authInternalTimeoutMs,
});

// Ordem de construção (ver o comentário em realtime/notifier.js): o
// notificador nasce sem `io` — conversationService já pode usá-lo,
// mas ele só "liga" depois que o Socket.IO existir, abaixo.
const realtimeNotifier = createRealtimeNotifier();

// Uma única instância de cada serviço, compartilhada entre REST
// (createApp) e WebSocket (createSocketServer) — mesmo estado de
// negócio, duas superfícies de protocolo.
const conversationService = createConversationService({
  conversationRepository,
  authInternalClient,
  realtimeNotifier,
});
const messageService = createMessageService({ messageRepository });

// Mesmo truque do notificador (realtime/notifier.js): o health check
// precisa de uma função estável desde a criação do `app`, mas o status
// real do Redis só existe depois do adaptador conectar, abaixo.
const redisStatusHolder = { status: () => 'connecting' };

const app = createApp({
  conversationService,
  messageService,
  jwtSecret: config.jwtSecret,
  mongoStatusFn: async () => mongoConnectionStatus(),
  redisStatusFn: async () => redisStatusHolder.status(),
  instanceId: config.instanceId,
});

const httpServer = http.createServer(app);

const io = createSocketServer({
  httpServer,
  jwtSecret: config.jwtSecret,
  conversationService,
  messageService,
  instanceId: config.instanceId,
});

realtimeNotifier.setIO(io);

const redisAdapterHandle = await attachRedisAdapter(io, config.redisUrl);
redisStatusHolder.status = redisAdapterHandle.status;

httpServer.listen(config.port, () => {
  console.log(`chat-service (${config.instanceId}) escutando na porta ${config.port}`);
});

async function shutdown(signal) {
  console.log(`${signal} recebido, encerrando chat-service (${config.instanceId})...`);
  io.close();
  await redisAdapterHandle.close();
  await mongoose.connection.close();
  process.exit(0);
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
