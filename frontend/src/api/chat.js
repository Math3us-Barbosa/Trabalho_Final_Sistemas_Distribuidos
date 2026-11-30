import { apiClient } from './client.js';

// Contrato §7.1 — chat-service (REST, via /api/chat, todas com JWT).
// Envio de mensagem (`message:send`) é WebSocket, fora do escopo desta
// fase (só REST) — por isso não há um `sendMessage` aqui.

export function listConversations(token) {
  return apiClient.get('/api/chat/conversations', { token });
}

export function createPrivateConversation(token, userId) {
  return apiClient.post('/api/chat/conversations/private', { userId }, { token });
}

export function createGroupConversation(token, name, memberIds) {
  return apiClient.post('/api/chat/conversations/group', { name, memberIds }, { token });
}

export function getMessages(token, conversationId, { before, after, limit } = {}) {
  return apiClient.get(`/api/chat/conversations/${conversationId}/messages`, {
    token,
    query: { before, after, limit },
  });
}
