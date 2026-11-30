import mongoose from 'mongoose';

const { Schema } = mongoose;

const memberSchema = new Schema(
  {
    userId: { type: String, required: true },
    username: { type: String, required: true },
  },
  { _id: false },
);

const conversationSchema = new Schema({
  type: { type: String, enum: ['private', 'group'], required: true },
  // Nome do grupo (obrigatório em grupos; ausente em privadas) — §5.2.
  // A obrigatoriedade condicional é regra de negócio (conversationService.js),
  // não de schema: o schema só limita o formato quando o campo existe.
  name: { type: String, trim: true, minlength: 1, maxlength: 50 },
  members: { type: [memberSchema], required: true },
  // Só private: "<menorUserId>:<maiorUserId>". Índice único parcial
  // abaixo garante no máximo uma conversa por par de usuários.
  pairKey: { type: String },
  createdBy: { type: String, required: true },
  createdAt: { type: Date, default: Date.now },
});

// "conversas do usuário" na conexão (§5.2) — consulta quente de listagem.
conversationSchema.index({ 'members.userId': 1 });

// Índice único parcial: aplica-se só quando pairKey existe, ou seja,
// só às conversas privadas. Garante no máximo uma conversa por par de
// usuários (idempotência de POST /conversations/private, §6.4).
conversationSchema.index(
  { pairKey: 1 },
  { unique: true, partialFilterExpression: { pairKey: { $exists: true } } },
);

export const Conversation = mongoose.model('Conversation', conversationSchema);
