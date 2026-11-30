import { useEffect, useRef, useState } from 'react';
import { useAuth } from '../context/AuthContext.jsx';
import { searchUsers } from '../api/auth.js';

const DEBOUNCE_MS = 300;

/**
 * Busca no diretório de usuários (GET /api/auth/users?search=, §7.1),
 * com debounce para não disparar uma requisição por tecla. Usado na
 * criação de conversa privada e de grupo (§6.4).
 */
export function UserSearchInput({ excludeUserIds = [], onPick, placeholder = 'Buscar por username...' }) {
  const { token, user: currentUser } = useAuth();
  const [term, setTerm] = useState('');
  const [results, setResults] = useState([]);
  const [loading, setLoading] = useState(false);
  const debounceRef = useRef(null);

  useEffect(() => {
    clearTimeout(debounceRef.current);
    if (!term.trim()) {
      setResults([]);
      return;
    }
    debounceRef.current = setTimeout(async () => {
      setLoading(true);
      try {
        const users = await searchUsers(token, term.trim());
        const excluded = new Set([...excludeUserIds, currentUser?.id]);
        setResults(users.filter((u) => !excluded.has(u.id)));
      } catch {
        setResults([]);
      } finally {
        setLoading(false);
      }
    }, DEBOUNCE_MS);

    return () => clearTimeout(debounceRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- excludeUserIds é um array novo a cada render; comparar por conteúdo não compensa aqui.
  }, [term, token, currentUser?.id]);

  return (
    <div className="user-search">
      <input type="text" value={term} placeholder={placeholder} onChange={(e) => setTerm(e.target.value)} />
      {loading && <p className="user-search__hint">Buscando...</p>}
      {!loading && term.trim() && results.length === 0 && (
        <p className="user-search__hint">Nenhum usuário encontrado.</p>
      )}
      {results.length > 0 && (
        <ul className="user-search__results">
          {results.map((u) => (
            <li key={u.id}>
              <button
                type="button"
                onClick={() => {
                  onPick(u);
                  setTerm('');
                  setResults([]);
                }}
              >
                {u.username}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
