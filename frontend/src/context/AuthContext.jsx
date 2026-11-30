import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import * as authApi from '../api/auth.js';

const STORAGE_KEY = 'chat.token';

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
      return;
    }
    authApi
      .me(token)
      .then((profile) => {
        setUser(profile);
        setStatus('authenticated');
      })
      .catch(() => {
        // Token expirado/inválido: não há como renovar (sem refresh
        // token, AD-04) — volta para a tela de login.
        localStorage.removeItem(STORAGE_KEY);
        setToken(null);
        setUser(null);
        setStatus('anonymous');
      });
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
