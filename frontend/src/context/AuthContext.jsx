import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import * as authApi from '../api/auth.js';
import { ApiError } from '../api/client.js';

const STORAGE_KEY = 'chat.token';

/**
 * Lê o payload do JWT guardado (`sub` = userId, `username`, `exp`, AD-04)
 * sem verificar a assinatura — isso é papel do servidor, que verifica
 * de novo em toda requisição (REST e handshake do Socket.IO). Serve só
 * para o F5 não esperar o auth nem deslogar quando ele está fora do ar.
 * Devolve null se o token estiver malformado ou já expirado.
 */
function userFromToken(token) {
  try {
    const base64 = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const json = decodeURIComponent(
      [...atob(base64)].map((c) => `%${c.charCodeAt(0).toString(16).padStart(2, '0')}`).join(''),
    );
    const payload = JSON.parse(json);
    if (!payload.sub || !payload.username) return null;
    if (payload.exp && payload.exp * 1000 <= Date.now()) return null;
    return { id: payload.sub, username: payload.username };
  } catch {
    return null;
  }
}

const AuthContext = createContext(null);

/**
 * JWT em `localStorage`, igual ao combinado em AD-04/§6.1: o logout é
 * só client-side (não há revogação de token), e a troca de senha não
 * invalida tokens já emitidos.
 */
export function AuthProvider({ children }) {
  const [token, setToken] = useState(() => localStorage.getItem(STORAGE_KEY));
  const [user, setUser] = useState(null);
  const [status, setStatus] = useState('loading'); // 'loading' | 'authenticated' | 'anonymous'

  useEffect(() => {
    if (!token) {
      setStatus('anonymous');
      return undefined;
    }

    function dropSession() {
      localStorage.removeItem(STORAGE_KEY);
      setToken(null);
      setUser(null);
      setStatus('anonymous');
    }

    // F5 entra na hora com os dados do próprio JWT (userId e username,
    // AD-04), sem esperar o auth responder. Token expirado ou malformado
    // já volta para o login aqui mesmo.
    const fromToken = userFromToken(token);
    if (!fromToken) {
      dropSession();
      return undefined;
    }
    setUser((current) => current ?? fromToken);
    setStatus('authenticated');

    // Confirmação com o servidor em segundo plano: só 401 (token
    // inválido/adulterado/expirado) ou 404 (usuário não existe mais)
    // derrubam a sessão. Auth fora do ar, timeout ou 5xx não deslogam —
    // o chat valida o token sozinho e continua funcionando (AD-04).
    let cancelled = false;
    authApi
      .me(token)
      .then((profile) => {
        if (!cancelled) setUser(profile);
      })
      .catch((err) => {
        if (cancelled) return;
        if (err instanceof ApiError && (err.status === 401 || err.status === 404)) dropSession();
      });
    return () => {
      cancelled = true;
    };
  }, [token]);

  const login = useCallback(async (username, password) => {
    const { token: newToken, user: loggedUser } = await authApi.login(username, password);
    localStorage.setItem(STORAGE_KEY, newToken);
    setToken(newToken);
    setUser(loggedUser);
    setStatus('authenticated');
  }, []);

  const register = useCallback(
    async (username, password) => {
      await authApi.register(username, password);
      await login(username, password);
    },
    [login],
  );

  const logout = useCallback(() => {
    localStorage.removeItem(STORAGE_KEY);
    setToken(null);
    setUser(null);
    setStatus('anonymous');
  }, []);

  const value = useMemo(
    () => ({ token, user, status, login, register, logout }),
    [token, user, status, login, register, logout],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth precisa estar dentro de <AuthProvider>');
  return ctx;
}
