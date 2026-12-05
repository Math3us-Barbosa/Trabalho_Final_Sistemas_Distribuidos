import { useEffect, useRef, useState } from 'react';
import { useAuth } from '../context/AuthContext.jsx';
import { useChat } from '../context/ChatContext.jsx';
import { ConversationList } from '../components/ConversationList.jsx';
import { MessageList } from '../components/MessageList.jsx';
import { MessageComposer } from '../components/MessageComposer.jsx';
import { NewPrivateConversationModal } from '../components/NewPrivateConversationModal.jsx';
import { NewGroupConversationModal } from '../components/NewGroupConversationModal.jsx';
import { ConnectionStatus } from '../components/ConnectionStatus.jsx';
import { GroupMembersMenu } from '../components/GroupMembersMenu.jsx';
import { conversationDisplayName } from '../utils/conversation.js';

/**
 * Layout principal (RF-06): lista de conversas + área de
 * mensagens/envio. Em telas estreitas (ver src/styles/app.css), as
 * duas metades viram telas separadas — `mobileView` controla qual
 * delas está visível. Dados vêm de `useChat()` (REST + tempo real,
 * uma única fonte de verdade).
 */
export function ChatPage() {
  const { user, logout } = useAuth();
  const {
    conversations,
    conversationsError,
    selectedConversationId,
    messages,
    messagesLoading,
    messagesError,
    selectConversation,
    upsertAndSelectConversation,
    sendMessage,
    retryMessage,
  } = useChat();

  const [modal, setModal] = useState(null); // null | 'private' | 'group'
  const [mobileView, setMobileView] = useState('list'); // 'list' | 'conversation'

  const selected = conversations.find((c) => c.id === selectedConversationId) ?? null;

  // Conversa aberta guardada na sessão da aba (sessionStorage), por
  // usuário: um F5 reabre a mesma conversa em vez de voltar à lista.
  const openConversationKey = user ? `chat.openConversation:${user.id}` : null;
  const restoredRef = useRef(false);

  useEffect(() => {
    if (restoredRef.current || !openConversationKey || conversations.length === 0) return;
    restoredRef.current = true;
    const savedId = sessionStorage.getItem(openConversationKey);
    if (savedId && !selectedConversationId && conversations.some((c) => c.id === savedId)) {
      selectConversation(savedId);
      setMobileView('conversation');
    }
  }, [openConversationKey, conversations, selectedConversationId, selectConversation]);

  useEffect(() => {
    if (openConversationKey && selectedConversationId) {
      sessionStorage.setItem(openConversationKey, selectedConversationId);
    }
  }, [openConversationKey, selectedConversationId]);

  function handleSelect(conversation) {
    selectConversation(conversation.id);
    setMobileView('conversation');
  }

  function handleConversationCreated(conversation) {
    setModal(null);
    upsertAndSelectConversation(conversation);
    setMobileView('conversation');
  }

  return (
    <div className="chat-page">
      <aside className={`pane pane--list ${mobileView === 'list' ? 'pane--visible-mobile' : ''}`}>
        <header className="pane__header">
          <span className="pane__title">Olá, {user?.username}</span>
          <button type="button" className="btn btn--link" onClick={logout}>
            Sair
          </button>
        </header>

        <div className="new-conversation-actions">
          <button type="button" className="btn" onClick={() => setModal('private')}>
            + Conversa privada
          </button>
          <button type="button" className="btn" onClick={() => setModal('group')}>
            + Grupo
          </button>
        </div>

        {conversationsError && <p className="form-error">{conversationsError}</p>}
        <ConversationList conversations={conversations} selectedId={selected?.id} onSelect={handleSelect} />

        <ConnectionStatus />
      </aside>

      <section className={`pane pane--conversation ${mobileView === 'conversation' ? 'pane--visible-mobile' : ''}`}>
        {selected ? (
          <>
            <header className="pane__header">
              <button
                type="button"
                className="btn btn--link pane__back"
                onClick={() => setMobileView('list')}
                aria-label="Voltar para a lista de conversas"
              >
                ← Voltar
              </button>
              <span className="pane__title">{conversationDisplayName(selected, user?.id)}</span>
              {selected.type === 'group' && <GroupMembersMenu conversation={selected} currentUserId={user?.id} />}
            </header>

            <div className="message-area">
              {messagesLoading && <p className="message-list__empty">Carregando...</p>}
              {messagesError && <p className="form-error">{messagesError}</p>}
              {!messagesLoading && (
                <MessageList
                  messages={messages}
                  isGroup={selected.type === 'group'}
                  onRetry={(clientMsgId, content) => retryMessage(selected.id, clientMsgId, content)}
                />
              )}
            </div>

            <MessageComposer onSend={(content) => sendMessage(selected.id, content)} />
          </>
        ) : (
          <div className="pane__placeholder">
            <p>Selecione uma conversa à esquerda, ou crie uma nova.</p>
          </div>
        )}
      </section>

      {modal === 'private' && (
        <NewPrivateConversationModal onClose={() => setModal(null)} onCreated={handleConversationCreated} />
      )}
      {modal === 'group' && (
        <NewGroupConversationModal onClose={() => setModal(null)} onCreated={handleConversationCreated} />
      )}
    </div>
  );
}
