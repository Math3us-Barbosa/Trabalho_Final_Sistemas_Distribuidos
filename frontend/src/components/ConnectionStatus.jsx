import { useChat } from '../context/ChatContext.jsx';

/**
 * Evidência de balanceamento (§6.2, §4.2), exibida discretamente —
 * não é informação de produto, é prova de que o sistema é distribuído
 * de verdade. Atualiza sozinha a cada reconexão, caso o balanceador
 * mande o socket para outra réplica.
 */
export function ConnectionStatus() {
  const { connected, sessionInfo } = useChat();

  return (
    <p className="connection-status" title="Instância do chat-service que está atendendo esta conexão em tempo real">
      <span className={connected ? 'connection-status__dot connection-status__dot--online' : 'connection-status__dot'} />
      {connected && sessionInfo ? `tempo real: ${sessionInfo.instanceId}` : 'conectando ao tempo real...'}
    </p>
  );
}
