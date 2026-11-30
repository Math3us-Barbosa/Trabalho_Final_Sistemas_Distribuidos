import mongoose from 'mongoose';

const { Schema } = mongoose;

// Schema definido por completo nesta fase (§5.2), inclusive os índices
// de idempotência e ordenação — mas sem caminho de escrita ainda: a
// criação de mensagens é responsabilidade do evento WebSocket
// `message:send` (§4.2, próxima fase). Esta fase só lê (histórico).
const messageSchema = new Schema({
  conversationId: { type: Schema.Types.ObjectId, required: true },
  // Extraídos do JWT, nunca do payload do cliente (AD-04) — quem
  // grava esses campos é a futura lógica de envio via WebSocket.
  senderId: { type: String, required: true },
  senderName: { type: String, required: true },
  content: { type: String, required: true, minlength: 1, maxlength: 2000 },
  // Chave de idempotência gerada pelo cliente (§8): reenvio da mesma
  // mensagem não duplica, graças ao índice único abaixo.
  clientMsgId: { type: String, required: true },
  createdAt: { type: Date, default: Date.now },
});

// Atende "últimas N mensagens antes de T" e "mensagens depois de T"
// (§6.5, §6.6) — a consulta quente do histórico.
messageSchema.index({ conversationId: 1, createdAt: 1, _id: 1 });

// Idempotência do envio (§8): um reenvio da mesma mensagem pelo mesmo
// remetente (mesmo clientMsgId) nunca gera duplicata.
messageSchema.index({ senderId: 1, clientMsgId: 1 }, { unique: true });

export const Message = mongoose.model('Message', messageSchema);
