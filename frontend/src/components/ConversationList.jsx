import { useAuth } from '../context/AuthContext.jsx';
import { conversationDisplayName } from '../utils/conversation.js';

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
              <span className="conversation-item__avatar" aria-hidden="true">
                {conversation.type === 'group' ? '👥' : '👤'}
              </span>
              <span className="conversation-item__name">{conversationDisplayName(conversation, user?.id)}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
