/**
 * Nome de exibição de uma conversa (§5.2): grupo mostra `name`;
 * privada mostra o username do outro membro (ela não tem `name`).
 */
export function conversationDisplayName(conversation, currentUserId) {
  if (conversation.type === 'group') return conversation.name;
  const other = conversation.members.find((m) => m.userId !== currentUserId);
  return other?.username ?? '(usuário removido)';
}
