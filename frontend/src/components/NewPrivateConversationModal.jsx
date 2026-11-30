import { useState } from 'react';
import { useAuth } from '../context/AuthContext.jsx';
import { createPrivateConversation } from '../api/chat.js';
import { UserSearchInput } from './UserSearchInput.jsx';
import { ApiError } from '../api/client.js';

/**
 * POST /api/chat/conversations/private {userId} (§7.1) — idempotente:
 * se já existir uma conversa com esse usuário, o backend devolve a
 * existente (200) em vez de criar outra (§6.4).
 */
export function NewPrivateConversationModal({ onClose, onCreated }) {
  const { token } = useAuth();
  const [error, setError] = useState(null);
  const [creating, setCreating] = useState(false);

  async function handlePick(user) {
    setError(null);
    setCreating(true);
    try {
      const { conversation } = await createPrivateConversation(token, user.id);
      onCreated(conversation);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Falha de conexão com o servidor.');
    } finally {
      setCreating(false);
    }
  }

  return (
    <div className="modal-overlay" role="dialog" aria-modal="true">
      <div className="modal">
        <header className="modal__header">
          <h2>Nova conversa privada</h2>
          <button type="button" className="modal__close" onClick={onClose} aria-label="Fechar">
            ×
          </button>
        </header>
        <p>Busque pelo username da pessoa com quem você quer conversar.</p>
        <UserSearchInput onPick={handlePick} />
        {creating && <p className="modal__hint">Criando conversa...</p>}
        {error && <p className="form-error">{error}</p>}
      </div>
    </div>
  );
}
