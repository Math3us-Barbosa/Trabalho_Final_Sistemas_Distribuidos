import { useEffect, useId, useRef, useState } from 'react';

/**
 * Dropdown com os membros de um grupo, no cabeçalho da conversa. Usa
 * só o que a conversa já traz (`members`, `createdBy`, §5.2/§7.1):
 * nenhuma chamada nova ao backend.
 *
 * A lista só existe no DOM enquanto está aberta — fechada, nenhum
 * username de membro aparece na página além dos das mensagens.
 */
export function GroupMembersMenu({ conversation, currentUserId }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef(null);
  const listId = useId();

  // Fecha com Esc ou clique fora.
  useEffect(() => {
    if (!open) return undefined;
    function onKeyDown(event) {
      if (event.key === 'Escape') setOpen(false);
    }
    function onPointerDown(event) {
      if (rootRef.current && !rootRef.current.contains(event.target)) setOpen(false);
    }
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('pointerdown', onPointerDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('pointerdown', onPointerDown);
    };
  }, [open]);

  // Trocar de conversa fecha o menu.
  useEffect(() => {
    setOpen(false);
  }, [conversation.id]);

  // Você primeiro, depois quem criou o grupo, depois o resto em ordem alfabética.
  const members = [...conversation.members].sort((a, b) => {
    const rank = (m) => (m.userId === currentUserId ? 0 : m.userId === conversation.createdBy ? 1 : 2);
    return rank(a) - rank(b) || a.username.localeCompare(b.username);
  });

  return (
    <div className="group-members" ref={rootRef}>
      <button
        type="button"
        className="group-members__toggle"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        onClick={() => setOpen((value) => !value)}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="9" cy="8" r="3.5" />
          <path d="M2.5 20a6.5 6.5 0 0 1 13 0" />
          <path d="M16 4.6a3.5 3.5 0 0 1 0 6.8" />
          <path d="M18.5 14.2A6.5 6.5 0 0 1 21.5 20" />
        </svg>
        {conversation.members.length} membros
        <svg className="group-members__chevron" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>

      {open && (
        <div className="group-members__panel" id={listId}>
          <p className="group-members__title">Membros do grupo</p>
          <ul className="group-members__list">
            {members.map((member) => (
              <li key={member.userId} className="group-members__item">
                <span className="group-members__avatar" aria-hidden="true">
                  {member.username.slice(0, 1).toUpperCase()}
                </span>
                <span className="group-members__name">{member.username}</span>
                {member.userId === currentUserId && <span className="group-members__tag">você</span>}
                {member.userId === conversation.createdBy && (
                  <span className="group-members__tag group-members__tag--admin">criador</span>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
