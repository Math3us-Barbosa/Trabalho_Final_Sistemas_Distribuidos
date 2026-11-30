import { Message } from '../models/Message.js';

function mapDoc(doc) {
  return {
    id: doc._id.toString(),
    conversationId: doc.conversationId.toString(),
    senderId: doc.senderId,
    senderName: doc.senderName,
    content: doc.content,
    clientMsgId: doc.clientMsgId,
    createdAt: doc.createdAt,
  };
}

// Duplicate key do MongoDB (índice único `(senderId, clientMsgId)`, §5.2).
const DUPLICATE_KEY_ERROR_CODE = 11000;

/**
 * Repositório de mensagens sobre MongoDB (§5.2), com o caminho de
 * escrita do `message:send` (§6.3, §8).
 */
export function createMessageRepository() {
  return {
    /**
     * Insere a mensagem; herda `writeConcern: majority` da conexão
     * (AD-11, src/db.js) — só retorna depois de confirmada pela
     * maioria do replica set.
     *
     * Idempotência por `(senderId, clientMsgId)` (§8): se o cliente
     * reenvia a mesma mensagem (ex.: caiu entre persistir e receber o
     * ack), o índice único rejeita a segunda inserção. Em vez de
     * propagar o erro, busca a mensagem já existente e a retorna com
     * `created: false` — quem chama (o handler de `message:send`)
     * republica na sala mesmo assim, para o caso de a instância ter
     * caído exatamente entre persistir e publicar na primeira vez.
     */
    async create({ conversationId, senderId, senderName, content, clientMsgId }) {
      try {
        const doc = await Message.create({ conversationId, senderId, senderName, content, clientMsgId });
        return { created: true, message: mapDoc(doc) };
      } catch (err) {
        if (err?.code === DUPLICATE_KEY_ERROR_CODE) {
          const existing = await Message.findOne({ senderId, clientMsgId }).exec();
          if (existing) {
            return { created: false, message: mapDoc(existing) };
          }
        }
        throw err;
      }
    },

    /**
     * Histórico paginado (§6.5, §6.6, §7.1):
     * - `before`: últimas `limit` mensagens antes de T (rolagem para trás);
     * - `after`: mensagens depois de T (recuperação após reconexão);
     * - nenhum dos dois: as `limit` mensagens mais recentes.
     * Sempre retorna em ordem cronológica ascendente (mais antiga primeiro),
     * a ordem em que o frontend as anexa à conversa.
     */
    async listByConversation({ conversationId, before, after, limit }) {
      const query = { conversationId };

      if (before) {
        query.createdAt = { $lt: before };
        const docs = await Message.find(query).sort({ createdAt: -1, _id: -1 }).limit(limit).exec();
        return docs.reverse().map(mapDoc);
      }

      if (after) {
        query.createdAt = { $gt: after };
        const docs = await Message.find(query).sort({ createdAt: 1, _id: 1 }).limit(limit).exec();
        return docs.map(mapDoc);
      }

      const docs = await Message.find(query).sort({ createdAt: -1, _id: -1 }).limit(limit).exec();
      return docs.reverse().map(mapDoc);
    },
  };
}
