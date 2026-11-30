import { useState } from 'react';
import { useAuth } from '../context/AuthContext.jsx';
import { createGroupConversation } from '../api/chat.js';
import { UserSearchInput } from './UserSearchInput.jsx';
import { groupNameError } from '../validation.js';
import { ApiError } from '../api/client.js';

// §5.2: grupo exige nome e no mínimo 3 membros incluindo o criador —
// ou seja, pelo menos 2 outros membros selecionados aqui.
const MIN_OTHER_MEMBERS = 2;

/** POST /api/chat/conversations/group {name, memberIds} (§7.1, §6.4). */
export function NewGroupConversationModal({ onClose, onCreated }) {
  const { token } = useAuth();
  const [name, setName] = useState('');
  const [members, setMembers] = useState([]); // [{id, username}]
  const [error, setError] = useState(null);
  const [creating, setCreating] = useState(false);

  function addMember(user) {
    setMembers((prev) => (prev.some((m) => m.id === user.id) ? prev : [...prev, user]));
  }

  function removeMember(userId) {
    setMembers((prev) => prev.filter((m) => m.id !== userId));
  }

  async function handleSubmit(event) {
    event.preventDefault();
    setError(null);

    const nameProblem = groupNameError(name);
    if (nameProblem) {
      setError(nameProblem);
      return;
    }
    if (members.length < MIN_OTHER_MEMBERS) {
      setError(`Selecione ao menos ${MIN_OTHER_MEMBERS} outros membros (grupo precisa de 3 pessoas no total).`);
      return;
    }

    setCreating(true);
    try {
      const { conversation } = await createGroupConversation(
        token,
        name.trim(),
        members.map((m) => m.id),
      );
      onCreated(conversation);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Falha de conexão com o servidor.');
    } finally {
      setCreating(false);
    }
  }

  return (
    <div className="modal-overlay" role="dialog" aria-modal="true">
      <form className="modal" onSubmit={handleSubmit}>
        <header className="modal__header">
          <h2>Novo grupo</h2>
          <button type="button" className="modal__close" onClick={onClose} aria-label="Fechar">
            ×
          </button>
        </header>

        <label className="field">
          <span>Nome do grupo</span>
          <input type="text" value={name} onChange={(e) => setName(e.target.value)} maxLength={50} />
        </label>

        <p>
          Membros selecionados ({members.length}; mínimo {MIN_OTHER_MEMBERS}, além de você):
        </p>
        {members.length > 0 && (
          <ul className="member-chip-list">
            {members.map((m) => (
              <li key={m.id} className="member-chip">
                {m.username}
                <button type="button" onClick={() => removeMember(m.id)} aria-label={`Remover ${m.username}`}>
                  ×
                </button>
              </li>
            ))}
          </ul>
        )}

        <UserSearchInput excludeUserIds={members.map((m) => m.id)} onPick={addMember} placeholder="Adicionar membro..." />

        {error && <p className="form-error">{error}</p>}

        <button type="submit" className="btn btn--primary" disabled={creating}>
          {creating ? 'Criando...' : 'Criar grupo'}
        </button>
      </form>
    </div>
  );
}
