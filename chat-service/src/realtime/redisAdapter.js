import { createClient } from 'redis';
import { createAdapter } from '@socket.io/redis-adapter';

/**
 * Backplane de tempo real entre instâncias do chat (AD-07): cada
 * réplica publica os eventos de sala no Redis, e todas as réplicas
 * inscritas entregam aos seus sockets locais. É o adaptador oficial
 * do Socket.IO — nenhum código de coordenação próprio precisa existir
 * para `io.to(sala).emit(...)` e `io.in(...).socketsJoin(...)`
 * funcionarem entre instâncias (§6.3, §6.4).
 *
 * Dois clientes são necessários (pub e sub): o protocolo Redis exige
 * uma conexão dedicada enquanto está em modo subscribe.
 */
export async function attachRedisAdapter(io, redisUrl) {
  const pubClient = createClient({ url: redisUrl });
  const subClient = pubClient.duplicate();

  pubClient.on('error', (err) => console.error('redis (pub) erro:', err.message));
  subClient.on('error', (err) => console.error('redis (sub) erro:', err.message));

  await Promise.all([pubClient.connect(), subClient.connect()]);

  io.adapter(createAdapter(pubClient, subClient));

  return {
    status() {
      return pubClient.isReady && subClient.isReady ? 'connected' : 'disconnected';
    },
    async close() {
      await Promise.all([pubClient.quit(), subClient.quit()]);
    },
  };
}
