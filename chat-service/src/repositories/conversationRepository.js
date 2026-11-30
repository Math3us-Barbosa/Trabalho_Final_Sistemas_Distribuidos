import { Conversation } from '../models/Conversation.js';

function mapDoc(doc) {
  return {
    id: doc._id.toString(),
    type: doc.type,
    name: doc.name ?? null,
    members: doc.members.map((m) => ({ userId: m.userId, username: m.username })),
    pairKey: doc.pairKey ?? null,
    createdBy: doc.createdBy,
    createdAt: doc.createdAt,
  };
}

/**
 * Repositório de conversas sobre MongoDB (§5.2, AD-05) — só tradução
 * entre documentos e objetos de domínio; as regras de negócio (nome
 * obrigatório em grupo, mínimo de membros, idempotência via pairKey)
 * ficam em services/conversationService.js.
 */
export function createConversationRepository() {
  return {
    async create({ type, name, members, pairKey, createdBy }) {
      const doc = await Conversation.create({ type, name, members, pairKey, createdBy });
      return mapDoc(doc);
    },

    async findById(id) {
      const doc = await Conversation.findById(id).lean({ virtuals: false }).exec().catch(() => null);
      return doc ? mapDoc({ ...doc, members: doc.members }) : null;
    },

    async findByPairKey(pairKey) {
      const doc = await Conversation.findOne({ pairKey }).exec();
      return doc ? mapDoc(doc) : null;
    },

    /**
     * Conversas do usuário, ordenadas pela última atividade (§7.1).
     * Nesta fase (sem envio de mensagens ainda) não existe um campo de
     * "última atividade" real: a melhor aproximação disponível é a
     * data de criação da conversa. Quando o envio via WebSocket
     * existir, isto passa a ordenar por um `lastMessageAt` atualizado
     * a cada mensagem — ver docs/architecture.md se este comentário
     * ainda estiver aqui quando essa fase chegar.
     */
    async listByUserId(userId) {
      const docs = await Conversation.find({ 'members.userId': userId })
        .sort({ createdAt: -1 })
        .exec();
      return docs.map(mapDoc);
    },
  };
}
