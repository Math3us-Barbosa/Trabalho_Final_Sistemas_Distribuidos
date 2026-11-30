/**
 * Cliente REST fino contra o contrato §7.1, via o gateway (AD-03) —
 * exercita o caminho público de verdade, como pede a AD-12 ("via API
 * pública"). `baseUrl` é configurável para rodar o gerador de outra
 * máquina, apontando ao IP do host (§12.4).
 */
export function createHttpClient(baseUrl) {
  async function request(path, { method = 'GET', body, token } = {}) {
    const headers = {};
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (token) headers.Authorization = `Bearer ${token}`;

    const response = await fetch(`${baseUrl}${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });

    const text = await response.text();
    const payload = text ? JSON.parse(text) : null;
    return { status: response.status, ok: response.ok, body: payload };
  }

  return {
    register(username, password) {
      return request('/api/auth/register', { method: 'POST', body: { username, password } });
    },
    login(username, password) {
      return request('/api/auth/login', { method: 'POST', body: { username, password } });
    },
    createPrivateConversation(token, userId) {
      return request('/api/chat/conversations/private', { method: 'POST', body: { userId }, token });
    },
    createGroupConversation(token, name, memberIds) {
      return request('/api/chat/conversations/group', { method: 'POST', body: { name, memberIds }, token });
    },
    getMessages(token, conversationId, { before, after, limit = 100 } = {}) {
      const query = new URLSearchParams({ limit: String(limit) });
      if (before) query.set('before', before);
      if (after) query.set('after', after);
      return request(`/api/chat/conversations/${conversationId}/messages?${query}`, { token });
    },
  };
}
