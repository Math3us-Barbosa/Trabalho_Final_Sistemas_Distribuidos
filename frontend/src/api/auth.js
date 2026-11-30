import { apiClient } from './client.js';

// Contrato §7.1 — auth-service (público, via /api/auth).

export function register(username, password) {
  return apiClient.post('/api/auth/register', { username, password });
}

export function login(username, password) {
  return apiClient.post('/api/auth/login', { username, password });
}

export function me(token) {
  return apiClient.get('/api/auth/me', { token });
}

export function changePassword(token, currentPassword, newPassword) {
  return apiClient.put('/api/auth/me/password', { currentPassword, newPassword }, { token });
}

/** Diretório de usuários (máx. 20), usado na criação de conversas (§6.4). */
export function searchUsers(token, search) {
  return apiClient.get('/api/auth/users', { token, query: { search } });
}
