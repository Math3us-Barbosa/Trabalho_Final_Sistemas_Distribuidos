import { useAuth } from '../context/AuthContext.jsx';

// Data e hora em toda mensagem ("04/12/2026 01:03"); o title traz os segundos.
function formatDateTime(isoString) {
  const date = new Date(isoString);
  const day = date.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' });
  const time = date.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  return `${day} ${time}`;
}

function formatFullDateTime(isoString) {
  return new Date(isoString).toLocaleString('pt-BR', { dateStyle: 'full', timeStyle: 'medium' });
}

/**
 * Histórico de uma conversa, em ordem cronológica ascendente (mais
 * antiga primeiro — contrato do ChatContext/messageRepository).
 * Mensagens otimistas (ainda sem ack, §8) aparecem com "enviando...";
 * se esgotarem as tentativas automáticas, com um botão para reenviar
 * manualmente (mesmo clientMsgId).
 */
export function MessageList({ messages, isGroup, onRetry }) {
  const { user } = useAuth();

  if (messages.length === 0) {
    return <p className="message-list__empty">Nenhuma mensagem nesta conversa ainda.</p>;
  }

  return (
    <ul className="message-list">
      {messages.map((message) => {
        const own = message.senderId === user?.id;
        return (
          <li key={message.id} className={own ? 'message message--own' : 'message'}>
            <div className="message__bubble">
              {isGroup && !own && <div className="message__sender">{message.senderName}</div>}
              {/* Texto puro — nunca HTML do remetente (§11, evita XSS). */}
              <div className="message__content">{message.content}</div>
              <div className="message__footer">
                {message.pending && <span className="message__status">enviando...</span>}
                {message.failed && (
                  <button
                    type="button"
                    className="message__retry"
                    onClick={() => onRetry(message.clientMsgId, message.content)}
                    title={message.error}
                  >
                    falhou — tentar de novo
                  </button>
                )}
                {!message.pending && !message.failed && (
                  <time className="message__time" dateTime={message.createdAt} title={formatFullDateTime(message.createdAt)}>
                    {formatDateTime(message.createdAt)}
                  </time>
                )}
              </div>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
