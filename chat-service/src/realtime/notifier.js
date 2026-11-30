/**
 * Notifica os membros de uma conversa recém-criada (§6.4): coloca os
 * sockets de cada membro na sala da conversa — em qualquer instância
 * em que estejam conectados — e avisa com `conversation:new`. Nesta
 * fase (instância única) `io.in(...).socketsJoin(...)` só afeta
 * sockets locais; com o adaptador Redis (fase seguinte) passa a
 * alcançar sockets em outras instâncias sem mudança nesta função.
 *
 * Construído sem `io` (late binding via `setIO`) para resolver uma
 * dependência circular de inicialização: `conversationService` (que
 * usa este notificador) precisa existir antes do Express `app`, que
 * precisa existir antes do `httpServer`, que precisa existir antes do
 * `io`. `setIO` é chamado em server.js logo depois que `io` é criado
 * — sempre antes de `httpServer.listen()`, ou seja, antes de qualquer
 * requisição real chegar.
 */
export function createRealtimeNotifier() {
  let io = null;

  return {
    setIO(realIo) {
      io = realIo;
    },

    notifyNewConversation(conversation) {
      if (!io) return; // defensivo: não deveria ocorrer em produção (ver nota acima)

      const conversationRoom = `conv:${conversation.id}`;

      for (const member of conversation.members) {
        const userRoom = `user:${member.userId}`;
        io.in(userRoom).socketsJoin(conversationRoom);
        io.to(userRoom).emit('conversation:new', conversation);
      }
    },
  };
}
