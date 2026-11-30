let counter = 0;
function nextId() {
  counter += 1;
  return `msg-${counter}`;
}

/**
 * Repositório de mensagens em memória, mesma interface de
 * src/repositories/messageRepository.js — inclusive a idempotência de
 * `create` por `(senderId, clientMsgId)`, que é o que os testes de
 * "reenvio não duplica" (§8) precisam de verdade.
 */
export function createFakeMessageRepository(seedMessages = []) {
  const messages = [...seedMessages];

  return {
    async create({ conversationId, senderId, senderName, content, clientMsgId }) {
      const existing = messages.find((m) => m.senderId === senderId && m.clientMsgId === clientMsgId);
      if (existing) {
        return { created: false, message: existing };
      }

      const message = {
        id: nextId(),
        conversationId,
        senderId,
        senderName,
        content,
        clientMsgId,
        createdAt: new Date(),
      };
      messages.push(message);
      return { created: true, message };
    },

    async listByConversation({ conversationId, before, after, limit }) {
      let filtered = messages.filter((m) => m.conversationId === conversationId);

      if (before) {
        filtered = filtered.filter((m) => m.createdAt < before);
        filtered.sort((a, b) => b.createdAt - a.createdAt);
        return filtered.slice(0, limit).reverse();
      }

      if (after) {
        filtered = filtered.filter((m) => m.createdAt > after);
        filtered.sort((a, b) => a.createdAt - b.createdAt);
        return filtered.slice(0, limit);
      }

      filtered.sort((a, b) => b.createdAt - a.createdAt);
      return filtered.slice(0, limit).reverse();
    },

    // Só para inspecionar o estado em testes (ex.: "não duplicou").
    _debugAllMessages() {
      return [...messages];
    },
  };
}
