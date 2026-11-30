import { AuthProvider, useAuth } from './context/AuthContext.jsx';
import { ChatProvider } from './context/ChatContext.jsx';
import { AuthPage } from './pages/AuthPage.jsx';
import { ChatPage } from './pages/ChatPage.jsx';

function AppShell() {
  const { status } = useAuth();

  if (status === 'loading') {
    return <div className="app-loading">Carregando...</div>;
  }

  if (status !== 'authenticated') {
    return <AuthPage />;
  }

  // ChatProvider só existe depois de autenticado: precisa do token
  // para abrir o Socket.IO (§6.2) e para as chamadas REST.
  return (
    <ChatProvider>
      <ChatPage />
    </ChatProvider>
  );
}

export function App() {
  return (
    <AuthProvider>
      <AppShell />
    </AuthProvider>
  );
}
