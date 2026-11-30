import { useState } from 'react';
import { useAuth } from '../context/AuthContext.jsx';
import { usernameError, passwordError } from '../validation.js';
import { ApiError } from '../api/client.js';

/** Tela de cadastro/login — alterna entre os dois modos (§6.1). */
export function AuthPage() {
  const { login, register } = useAuth();
  const [mode, setMode] = useState('login'); // 'login' | 'register'
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [fieldErrors, setFieldErrors] = useState({});
  const [formError, setFormError] = useState(null);
  const [submitting, setSubmitting] = useState(false);

  function validate() {
    const errors = {
      username: usernameError(username),
      password: passwordError(password),
    };
    setFieldErrors(errors);
    return !errors.username && !errors.password;
  }

  async function handleSubmit(event) {
    event.preventDefault();
    setFormError(null);
    if (!validate()) return;

    setSubmitting(true);
    try {
      if (mode === 'login') {
        await login(username, password);
      } else {
        await register(username, password);
      }
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 409) setFormError('Esse username já está em uso.');
        else if (err.status === 401) setFormError('Username ou senha incorretos.');
        else if (err.status === 400) setFormError(err.message);
        else setFormError('Não foi possível completar a operação. Tente novamente.');
      } else {
        setFormError('Falha de conexão com o servidor.');
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="auth-page">
      <form className="auth-card" onSubmit={handleSubmit}>
        <h1>Chat Distribuído</h1>
        <div className="auth-tabs">
          <button
            type="button"
            className={mode === 'login' ? 'auth-tab auth-tab--active' : 'auth-tab'}
            onClick={() => setMode('login')}
          >
            Entrar
          </button>
          <button
            type="button"
            className={mode === 'register' ? 'auth-tab auth-tab--active' : 'auth-tab'}
            onClick={() => setMode('register')}
          >
            Criar conta
          </button>
        </div>

        <label className="field">
          <span>Username</span>
          <input
            type="text"
            autoComplete="username"
            value={username}
            onChange={(e) => setUsername(e.target.value.trim().toLowerCase())}
          />
          {fieldErrors.username && <small className="field-error">{fieldErrors.username}</small>}
        </label>

        <label className="field">
          <span>Senha</span>
          <input
            type="password"
            autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          {fieldErrors.password && <small className="field-error">{fieldErrors.password}</small>}
        </label>

        {formError && <p className="form-error">{formError}</p>}

        {/* Texto distinto do das abas acima ("Entrar" / "Criar conta"):
            dois elementos com o mesmo texto na mesma tela confundem
            leitores de tela e qualquer seletor por texto. */}
        <button type="submit" className="btn btn--primary" disabled={submitting}>
          {submitting ? 'Enviando...' : mode === 'login' ? 'Acessar' : 'Cadastrar'}
        </button>
      </form>
    </div>
  );
}
