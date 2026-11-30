let counter = 0;
function nextId() {
  counter += 1;
  return `conv-${counter}`;
}

/**
 * Repositório de conversas em memória, mesma interface de
 * src/repositories/conversationRepository.js — substitui o Mongo real
 * nos testes unitários.
 */
export function createFakeConversationRepository() {
  const byId = new Map();
  const byPairKey = new Map();

  return {
    async create({ type, name, members, pairKey, createdBy }) {
      const conversation = {
        id: nextId(),
        type,
        name: name ?? null,
        members,
        pairKey: pairKey ?? null,
        createdBy,
        createdAt: new Date(),
      };
      byId.set(conversation.id, conversation);
      if (pairKey) byPairKey.set(pairKey, conversation);
      return conversation;
    },

    async findById(id) {
      return byId.get(id) ?? null;
    },

    async findByPairKey(pairKey) {
      return byPairKey.get(pairKey) ?? null;
    },

    async listByUserId(userId) {
      return [...byId.values()]
        .filter((c) => c.members.some((m) => m.userId === userId))
        .sort((a, b) => b.createdAt - a.createdAt);
    },
  };
}
