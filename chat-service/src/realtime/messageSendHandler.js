/**
 * Lógica de `message:send` (§6.3), isolada do Socket.IO: recebe o
 * usuário já autenticado pelo handshake (`user`, vindo do JWT) e uma
 * função `publish` injetada para o broadcast. Isso permite testar a
 * regra "persistir antes de publicar" e a idempotência sem precisar
 * de um servidor Socket.IO real — mesmo padrão de DI do resto do
 * projeto (repositórios/clientes fake nos testes).
 *
 * Contrato de retorno = contrato do ack da §7.1:
 * `{ ok: true, message }` ou `{ ok: false, error }`.
 */
export function createMessageSendHandler({ conversationService, messageService, publish }) {
  return async function handleMessageSend({ user, payload }) {
    const { conversationId, content, clientMsgId } = payload ?? {};

    try {
      // Valida membership antes de tocar no banco (§4.2: "valida que o
      // remetente é membro da conversa"). Lança NotFoundError/ForbiddenError.
      await conversationService.getConversationForMember({ conversationId, userId: user.id });

      // A identidade do remetente vem sempre de `user` (JWT da conexão,
      // AD-04) — nunca de `payload`, mesmo que o cliente tente mandar
      // senderId/senderName no corpo do evento.
      const { message } = await messageService.createMessage({
        conversationId,
        sender: user,
        content,
        clientMsgId,
      });

      // "Persistir antes de publicar" (§8): só chega aqui depois do
      // createMessage ter confirmado a escrita (ou encontrado o
      // reenvio idempotente). Reenvio republica mesmo assim — cobre o
      // caso de a instância ter caído entre persistir e publicar na
      // primeira tentativa.
      publish(conversationId, message);

      return { ok: true, message };
    } catch (err) {
      // Nenhuma publicação ocorre se a escrita (ou a validação) falhar.
      return { ok: false, error: err.message };
    }
  };
}
