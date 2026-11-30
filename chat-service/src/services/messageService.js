import { ValidationError } from '../errors.js';
import { isValidLimit, isValidMessageContent, MESSAGES_DEFAULT_LIMIT } from '../validation.js';

/**
 * Lógica de negócio de mensagens: histórico paginado (REST, §6.5/§6.6)
 * e envio (WebSocket, §6.3/§8). A checagem de membership é feita por
 * quem chama (conversationService.getConversationForMember) antes de
 * chegar aqui, nos dois casos.
 */
export function createMessageService({ messageRepository }) {
  async function listMessages({ conversationId, before, after, limit }) {
    if (before !== undefined && after !== undefined) {
      throw new ValidationError('informe apenas um de "before" ou "after", não os dois');
    }

    let parsedBefore;
    let parsedAfter;

    if (before !== undefined) {
      parsedBefore = new Date(before);
      if (Number.isNaN(parsedBefore.getTime())) {
        throw new ValidationError('"before" deve ser uma data ISO válida');
      }
    }

    if (after !== undefined) {
      parsedAfter = new Date(after);
      if (Number.isNaN(parsedAfter.getTime())) {
        throw new ValidationError('"after" deve ser uma data ISO válida');
      }
    }

    const parsedLimit = limit === undefined ? MESSAGES_DEFAULT_LIMIT : Number(limit);
    if (!isValidLimit(parsedLimit)) {
      throw new ValidationError('"limit" deve ser um inteiro entre 1 e 100');
    }

    return messageRepository.listByConversation({
      conversationId,
      before: parsedBefore,
      after: parsedAfter,
      limit: parsedLimit,
    });
  }

  /**
   * Envio de mensagem (§6.3): valida o conteúdo e persiste. A
   * identidade do remetente (`sender`) sempre vem de quem chama a
   * partir do JWT da conexão — nunca do payload do cliente (AD-04).
   * Quem chama decide o que fazer com `result.created` (se é um
   * reenvio idempotente ou uma mensagem nova) — aqui só persistimos.
   */
  async function createMessage({ conversationId, sender, content, clientMsgId }) {
    if (!isValidMessageContent(content)) {
      throw new ValidationError('conteúdo da mensagem inválido: 1-2000 caracteres');
    }
    if (typeof clientMsgId !== 'string' || clientMsgId.length === 0) {
      throw new ValidationError('clientMsgId é obrigatório');
    }

    return messageRepository.create({
      conversationId,
      senderId: sender.id,
      senderName: sender.username,
      content,
      clientMsgId,
    });
  }

  return { listMessages, createMessage };
}
