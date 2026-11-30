import { useState } from 'react';

/**
 * Envio de mensagem (`message:send`, §6.3) — agora ligado ao
 * WebSocket via `onSend` (ChatContext.sendMessage). A UI é otimista:
 * o ChatContext já insere a mensagem na tela antes do ack chegar.
 */
export function MessageComposer({ onSend }) {
  const [content, setContent] = useState('');

  function handleSubmit(event) {
    event.preventDefault();
    if (!content.trim()) return;
    onSend(content);
    setContent('');
  }

  function handleKeyDown(event) {
    // Enter envia; Shift+Enter quebra linha.
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      handleSubmit(event);
    }
  }

  return (
    <form className="message-composer" onSubmit={handleSubmit}>
      <textarea
        className="message-composer__input"
        placeholder="Escreva uma mensagem..."
        value={content}
        onChange={(e) => setContent(e.target.value)}
        onKeyDown={handleKeyDown}
        rows={1}
      />
      <button type="submit" className="btn btn--primary" disabled={!content.trim()}>
        Enviar
      </button>
    </form>
  );
}
