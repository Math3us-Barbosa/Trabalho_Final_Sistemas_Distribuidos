import { useAuth } from '../context/AuthContext.jsx';
import { conversationDisplayName } from '../utils/conversation.js';

// Ícones puramente decorativos (o <span> que os contém é aria-hidden):
// sem texto, para não criar um segundo elemento com o nome de ninguém.
function PersonIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="8" r="4" />
      <path d="M4 21a8 8 0 0 1 16 0" />
    </svg>
  );
}

function GroupIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="9" cy="8" r="3.5" />
      <path d="M2.5 20a6.5 6.5 0 0 1 13 0" />
      <path d="M16 4.6a3.5 3.5 0 0 1 0 6.8" />
      <path d="M18.5 14.2A6.5 6.5 0 0 1 21.5 20" />
    </svg>
  );
}

/** Lista de conversas do usuário (GET /api/chat/conversations, §7.1), já ordenada pelo backend. */
export function ConversationList({ conversations, selectedId, onSelect }) {
  const { user } = useAuth();

  if (conversations.length === 0) {
    return <p className="conversation-list__empty">Nenhuma conversa ainda. Crie uma abaixo.</p>;
  }

  return (
    <ul className="conversation-list">
      {conversations.map((conversation) => {
        const isSelected = conversation.id === selectedId;
        return (
          <li key={conversation.id}>
            <button
              type="button"
              className={isSelected ? 'conversation-item conversation-item--selected' : 'conversation-item'}
              onClick={() => onSelect(conversation)}
            >
              <span
                className={
                  conversation.type === 'group'
                    ? 'conversation-item__avatar conversation-item__avatar--group'
                    : 'conversation-item__avatar'
                }
                aria-hidden="true"
              >
                {conversation.type === 'group' ? <GroupIcon /> : <PersonIcon />}
              </span>
              <span className="conversation-item__name">{conversationDisplayName(conversation, user?.id)}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
