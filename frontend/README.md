# frontend

SPA responsiva de chat (RF-06). React + **Vite**, build estático servido pelo Nginx
(AD-10, `gateway/Dockerfile` compila este projeto num estágio e copia o `dist/`).

REST + tempo real (§7.1): cadastro, login, lista de conversas, histórico de
mensagens, criação de conversa privada (busca no diretório) e de grupo (nome +
membros), e agora envio/recebimento de mensagem de verdade via Socket.IO.

- **`src/context/ChatContext.jsx`** é a fonte única de verdade de conversas e
  mensagens — alimentada pelos dois canais (REST para carga inicial/histórico,
  WebSocket para push), nunca duplicada entre eles.
- **Conexão Socket.IO** (`io()`, sem URL — mesmo origin do gateway, AD-03;
  `transports: ['websocket']`, único que o servidor aceita, AD-06) com `auth: { token }`
  no handshake (§6.2). Em `npm run dev`, o Vite faz proxy de `/socket.io` (com
  upgrade de WS) para o gateway.
- **`session`** atualiza o `instanceId` mostrado discretamente no rodapé da lista
  de conversas (§6.2) — reflete a réplica real do chat atendendo a conexão, e
  muda sozinho se uma reconexão cair em outra.
- **Mensagem otimista:** aparece na tela com `clientMsgId` antes do ack (§8);
  sem resposta do servidor em 4s, reenvia com o **mesmo** `clientMsgId` (até 5
  tentativas); esgotadas, fica marcada como falha com botão de reenvio manual.
- **Dedup por `_id`:** toda inserção (push, ack, REST) passa por uma função que
  mantém unicidade por `_id` — a mensagem otimista (id temporário) é substituída
  pela persistida quando o ack ou o `message:new` chega, o que vier primeiro.
- **Recuperação após reconexão (§6.6):** a cada `session` (primeira conexão ou
  reconexão), recarrega a lista de conversas (pode ter perdido um
  `conversation:new`) e busca `?after=<última mensagem conhecida>` na conversa
  aberta — sem precisar recarregar a página. Mensagens pendentes de envio são
  reenviadas no mesmo evento.
- CSS moderno (flexbox/grid + media queries), sem framework de UI pesado.
  Conteúdo das mensagens renderizado como texto puro — sem `dangerouslySetInnerHTML`
  (§11, evita XSS).
- **Responsivo:** abaixo de 768px, a lista de conversas e a conversa aberta viram
  telas separadas (uma por vez, com botão "Voltar"); acima disso, lado a lado.

## Comandos

```bash
npm install
npm run dev     # contra o gateway do Compose (ajuste VITE_PROXY_TARGET se preciso)
npm run build   # build de produção, usado pelo Dockerfile do gateway
```

Desenvolvido contra o contrato de `docs/architecture.md` §7.1.
