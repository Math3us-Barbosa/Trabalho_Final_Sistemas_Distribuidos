# gateway

Nginx (**≥ 1.27.3**, requisito do parâmetro `resolve` no upstream) acumulando três papéis (AD-08).
É a **única porta exposta** do sistema.

| Caminho | Destino | Balanceamento |
|---|---|---|
| `/` (demais) | build estático do frontend | — |
| `/api/auth/*` | `auth-1`, `auth-2` | round-robin + `proxy_next_upstream` |
| `/api/chat/*` | `chat-1`…`chat-3` | round-robin + `proxy_next_upstream` |
| `/socket.io/*` | `chat-1`…`chat-3`, com upgrade WebSocket | `least_conn`, timeouts longos |
| `/internal/*` | **bloqueado** (não roteado) | — |

- `resolver 127.0.0.11 valid=10s` + `zone`/`server <host> resolve`: container reiniciado
  com novo IP volta à rotação. Plano B, se a versão não suportar: `ipv4_address` fixo no Compose.
- Healthchecks passivos (`max_fails`/`fail_timeout`) retiram réplicas que falham.
- Log de acesso com `$upstream_addr` — evidência de balanceamento para o CE-1 (§12.4).
- **Sem sessão fixa (sticky):** serviços stateless + WebSocket puro tornam-na desnecessária.
