import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import { useAuth } from './AuthContext.jsx';
import { listConversations, getMessages } from '../api/chat.js';

// §8: se o ack não chegar neste prazo, reenvia com o MESMO clientMsgId
// (nunca um novo — é a chave de idempotência). Limite de tentativas
// evita um reenvio infinito se o servidor estiver fora do ar; depois
// disso, a mensagem fica marcada como falha, com opção de tentar de novo.
const ACK_TIMEOUT_MS = 4000;
const MAX_SEND_ATTEMPTS = 5;

function optimisticId(clientMsgId) {
  return `optimistic:${clientMsgId}`;
}

/** Dedup por `_id` (§8) + ordem cronológica ascendente. */
function dedupeAndSort(messages) {
  const byId = new Map();
  for (const message of messages) byId.set(message.id, message);
  return [...byId.values()].sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
}

function upsertConversation(conversations, conversation) {
  const withoutIt = conversations.filter((c) => c.id !== conversation.id);
  return [conversation, ...withoutIt];
}

const ChatContext = createContext(null);

/**
 * Dono único dos dados de chat (conversas e mensagens), alimentado
 * por dois canais: REST (carga inicial, histórico, criação de
 * conversa) e WebSocket (push em tempo real). Dividir isso entre dois
 * lugares diferentes criaria duas fontes de verdade — por isso tudo
 * mora aqui, e ChatPage só lê.
 */
export function ChatProvider({ children }) {
  const { token, user } = useAuth();

  const [socket, setSocket] = useState(null);
  const [connected, setConnected] = useState(false);
  const [sessionInfo, setSessionInfo] = useState(null); // {userId, instanceId} — §6.2

  const [conversations, setConversations] = useState([]);
  const [conversationsError, setConversationsError] = useState(null);

  const [selectedConversationId, setSelectedConversationId] = useState(null);
  const [messagesByConversationId, setMessagesByConversationId] = useState({});
  const [messagesLoading, setMessagesLoading] = useState(false);
  const [messagesError, setMessagesError] = useState(null);

  // Refs para ler o estado "atual" de dentro de closures de longa
  // duração (handlers de socket, timers de reenvio) sem precisar
  // recriá-las a cada render nem disparar efeitos em cascata.
  const socketRef = useRef(null);
  const selectedConversationIdRef = useRef(null);
  const messagesByConversationIdRef = useRef({});
  const pendingRef = useRef(new Map()); // clientMsgId -> { conversationId, content, attempts, settled, timeoutId }

  useEffect(() => {
    selectedConversationIdRef.current = selectedConversationId;
  }, [selectedConversationId]);
  useEffect(() => {
    messagesByConversationIdRef.current = messagesByConversationId;
  }, [messagesByConversationId]);

  // --- conexão Socket.IO, autenticada pelo JWT (§6.2) -------------------
  useEffect(() => {
    if (!token) return undefined;

    // Sem URL: conecta no mesmo origin da página (AD-03) — em produção,
    // o gateway; em dev, o proxy do Vite (vite.config.js) encaminha.
    const newSocket = io({
      auth: { token },
      transports: ['websocket'], // servidor só aceita websocket (AD-06)
    });

    newSocket.on('connect', () => setConnected(true));
    newSocket.on('disconnect', () => setConnected(false));
    newSocket.on('session', (info) => setSessionInfo(info));

    socketRef.current = newSocket;
    setSocket(newSocket);

    return () => {
      newSocket.disconnect();
      socketRef.current = null;
      setSocket(null);
      setConnected(false);
      setSessionInfo(null);
    };
  }, [token]);

  // --- carregamento de conversas (REST) ---------------------------------
  const fetchConversations = useCallback(async () => {
    try {
      const list = await listConversations(token);
      setConversations(list);
      setConversationsError(null);
    } catch {
      setConversationsError('Não foi possível carregar as conversas.');
    }
  }, [token]);

  // Carga inicial via REST, independente do socket conectar: a
  // listagem de conversas é responsabilidade do REST (§4.2) e não deve
  // ficar hostage de o WebSocket funcionar. O efeito de `sessionInfo`
  // abaixo cobre o caso de ter perdido algo durante a (re)conexão.
  useEffect(() => {
    if (token) fetchConversations();
  }, [token, fetchConversations]);

  /**
   * Busca o que falta numa conversa já carregada: com histórico
   * existente, usa `?after=<createdAt da última mensagem conhecida>`
   * (§6.6); sem histórico, busca do zero (§6.2/§6.5).
   */
  const refreshConversationMessages = useCallback(
    async (conversationId) => {
      const existing = messagesByConversationIdRef.current[conversationId];
      const lastKnown = existing && existing.length > 0 ? existing[existing.length - 1].createdAt : undefined;

      try {
        const fresh = lastKnown
          ? await getMessages(token, conversationId, { after: lastKnown })
          : await getMessages(token, conversationId);
        setMessagesByConversationId((prev) => ({
          ...prev,
          [conversationId]: dedupeAndSort([...(prev[conversationId] ?? []), ...fresh]),
        }));
        setMessagesError(null);
      } catch {
        setMessagesError('Não foi possível atualizar o histórico desta conversa.');
      }
    },
    [token],
  );

  /**
   * Recuperação após (re)conexão (§6.2 na primeira vez, §6.6 nas
   * seguintes): recarrega a lista de conversas (pode ter perdido um
   * `conversation:new`) e busca o que faltou na conversa aberta.
   * Mensagens pendentes de envio são reenviadas (abaixo).
   */
  useEffect(() => {
    if (!sessionInfo) return;

    fetchConversations();

    const currentId = selectedConversationIdRef.current;
    if (currentId) {
      refreshConversationMessages(currentId);
    }

    for (const clientMsgId of pendingRef.current.keys()) {
      attemptSend(clientMsgId);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- intencional: só reage a sessionInfo (cada conexão/reconexão), lê o resto via refs.
  }, [sessionInfo, fetchConversations, refreshConversationMessages]);

  // --- eventos push: message:new e conversation:new (§6.3, §6.4) -------
  useEffect(() => {
    if (!socket) return undefined;

    function upsertRealMessage(conversationId, realMessage) {
      setMessagesByConversationId((prev) => {
        const existing = prev[conversationId];
        // Conversa nunca aberta nesta sessão: ignora o push. Quando o
        // usuário abrir, o REST já traz essa mensagem no histórico —
        // nada se perde.
        if (!existing) return prev;

        const withoutOptimistic = existing.filter((m) => m.id !== optimisticId(realMessage.clientMsgId));
        return { ...prev, [conversationId]: dedupeAndSort([...withoutOptimistic, realMessage]) };
      });
    }

    function settlePending(clientMsgId) {
      const pending = pendingRef.current.get(clientMsgId);
      if (pending && !pending.settled) {
        pending.settled = true;
        clearTimeout(pending.timeoutId);
        pendingRef.current.delete(clientMsgId);
      }
    }

    function handleMessageNew(message) {
      upsertRealMessage(message.conversationId, message);
      // Cobre a mensagem otimista ser resolvida pelo push da sala (que
      // também alcança o próprio remetente) antes do ack chegar.
      settlePending(message.clientMsgId);
    }

    function handleConversationNew(conversation) {
      setConversations((prev) => upsertConversation(prev, conversation));
    }

    socket.on('message:new', handleMessageNew);
    socket.on('conversation:new', handleConversationNew);

    return () => {
      socket.off('message:new', handleMessageNew);
      socket.off('conversation:new', handleConversationNew);
    };
  }, [socket]);

  // --- seleção de conversa -----------------------------------------------
  const selectConversation = useCallback(
    async (conversationId) => {
      setSelectedConversationId(conversationId);
      setMessagesError(null);

      if (messagesByConversationIdRef.current[conversationId]) {
        // Já carregada antes (ex.: o usuário voltou a ela): só busca o
        // que pode ter chegado enquanto estava em outra conversa.
        await refreshConversationMessages(conversationId);
        return;
      }

      setMessagesLoading(true);
      try {
        const history = await getMessages(token, conversationId);
        setMessagesByConversationId((prev) => ({ ...prev, [conversationId]: dedupeAndSort(history) }));
      } catch {
        setMessagesError('Não foi possível carregar o histórico desta conversa.');
      } finally {
        setMessagesLoading(false);
      }
    },
    [token, refreshConversationMessages],
  );

  const upsertAndSelectConversation = useCallback(
    (conversation) => {
      setConversations((prev) => upsertConversation(prev, conversation));
      selectConversation(conversation.id);
    },
    [selectConversation],
  );

  // --- envio: otimista + clientMsgId + reenvio sem ack (§6.3, §8) -------

  function patchOptimisticMessage(conversationId, clientMsgId, patch) {
    setMessagesByConversationId((prev) => {
      const existing = prev[conversationId] ?? [];
      const updated = existing.map((m) => (m.id === optimisticId(clientMsgId) ? { ...m, ...patch } : m));
      return { ...prev, [conversationId]: updated };
    });
  }

  function resolveWithRealMessage(conversationId, clientMsgId, realMessage) {
    setMessagesByConversationId((prev) => {
      const existing = prev[conversationId] ?? [];
      const withoutOptimistic = existing.filter((m) => m.id !== optimisticId(clientMsgId));
      return { ...prev, [conversationId]: dedupeAndSort([...withoutOptimistic, realMessage]) };
    });
  }

  function attemptSend(clientMsgId) {
    const pending = pendingRef.current.get(clientMsgId);
    if (!pending || pending.settled) return;

    pending.attempts += 1;
    const isLastAttempt = pending.attempts >= MAX_SEND_ATTEMPTS;
    patchOptimisticMessage(pending.conversationId, clientMsgId, { pending: true, failed: false });

    if (socketRef.current?.connected) {
      socketRef.current.emit(
        'message:send',
        { conversationId: pending.conversationId, content: pending.content, clientMsgId },
        (ack) => {
          if (pending.settled) return; // já resolvido por outro caminho (ex.: message:new chegou primeiro)
          pending.settled = true;
          clearTimeout(pending.timeoutId);
          pendingRef.current.delete(clientMsgId);

          if (ack?.ok) {
            resolveWithRealMessage(pending.conversationId, clientMsgId, ack.message);
          } else {
            patchOptimisticMessage(pending.conversationId, clientMsgId, {
              pending: false,
              failed: true,
              error: ack?.error ?? 'Falha ao enviar.',
            });
          }
        },
      );
    }
    // Se não está conectado agora, não emite nesta tentativa — o
    // próximo "session" (reconexão) dispara um novo attemptSend para
    // todo pendente ainda na fila (ver o efeito de sessionInfo acima).

    if (!isLastAttempt) {
      pending.timeoutId = setTimeout(() => attemptSend(clientMsgId), ACK_TIMEOUT_MS);
    } else {
      pending.timeoutId = setTimeout(() => {
        if (pending.settled) return;
        pending.settled = true;
        pendingRef.current.delete(clientMsgId);
        patchOptimisticMessage(pending.conversationId, clientMsgId, {
          pending: false,
          failed: true,
          error: 'Sem resposta do servidor após várias tentativas.',
        });
      }, ACK_TIMEOUT_MS);
    }
  }

  const sendMessage = useCallback(
    (conversationId, content) => {
      const trimmed = content.trim();
      if (!trimmed || !user) return;

      const clientMsgId = crypto.randomUUID();
      const optimisticMessage = {
        id: optimisticId(clientMsgId),
        conversationId,
        senderId: user.id,
        senderName: user.username,
        content: trimmed,
        clientMsgId,
        createdAt: new Date().toISOString(),
        pending: true,
        failed: false,
      };

      setMessagesByConversationId((prev) => ({
        ...prev,
        [conversationId]: dedupeAndSort([...(prev[conversationId] ?? []), optimisticMessage]),
      }));

      pendingRef.current.set(clientMsgId, { conversationId, content: trimmed, attempts: 0, settled: false, timeoutId: null });
      attemptSend(clientMsgId);
    },
    [user],
  );

  /** Reenvio manual pelo usuário, depois que as tentativas automáticas se esgotaram. Mesmo clientMsgId (§8). */
  const retryMessage = useCallback((conversationId, clientMsgId, content) => {
    pendingRef.current.set(clientMsgId, { conversationId, content, attempts: 0, settled: false, timeoutId: null });
    attemptSend(clientMsgId);
  }, []);

  const value = {
    connected,
    sessionInfo,
    conversations,
    conversationsError,
    selectedConversationId,
    messages: messagesByConversationId[selectedConversationId] ?? [],
    messagesLoading,
    messagesError,
    selectConversation,
    upsertAndSelectConversation,
    sendMessage,
    retryMessage,
  };

  return <ChatContext.Provider value={value}>{children}</ChatContext.Provider>;
}

export function useChat() {
  const ctx = useContext(ChatContext);
  if (!ctx) throw new Error('useChat precisa estar dentro de <ChatProvider>');
  return ctx;
}
