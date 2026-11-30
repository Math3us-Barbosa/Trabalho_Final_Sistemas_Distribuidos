# chat-service

Microsserviço de conversas, grupos e mensagens em tempo real (RF-02 a RF-05).
Node.js + Express + **Socket.IO v4**, dono exclusivo do MongoDB `rs0` (AD-05, AD-11).

- REST: criação de conversa privada (idempotente via `pairKey`) e de grupo, listagem
  de conversas e histórico paginado (`before`/`after`).
- WebSocket: handshake autenticado por JWT **validado localmente** (sem chamar o auth),
  salas `conv:<id>` e `user:<userId>`; transporte restrito a WebSocket puro (AD-06).
- Regra central: **persistir no MongoDB (`w: majority`) e só então publicar** no Redis (§8).
  Se a escrita falha, nada é publicado e o cliente reenvia com o mesmo `clientMsgId`.
- Entrega entre instâncias pelo `@socket.io/redis-adapter` (AD-07). Identidade do
  remetente vem **sempre do token**, nunca do payload.
- Stateless quanto a dados, 3 réplicas (`chat-1`…`chat-3`). Expõe `INSTANCE_ID` no
  evento `session` — evidência de balanceamento.

Contrato de rotas e eventos: `docs/architecture.md` §7.1. Fora do escopo: edição/remoção
de mensagens, recibos de leitura, digitação, presença, administração de grupo após a criação.
