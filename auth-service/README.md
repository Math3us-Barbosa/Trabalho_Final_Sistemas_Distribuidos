# auth-service

Microsserviço de autenticação e ciclo de vida do usuário (RF-01). Node.js + Express,
dono exclusivo do PostgreSQL (AD-05): nenhum outro serviço acessa esse banco.

- Cadastro, login com emissão de **JWT HS256**, `/me` e troca de senha. Senhas com
  **bcrypt nativo** (custo 10) — não `bcryptjs`, que bloquearia o event loop no login em massa (AD-04).
- Diretório de usuários para o frontend iniciar conversas.
- Endpoint interno `POST /internal/users/batch`, protegido por `X-Internal-Token` e
  **não exposto pelo gateway**, usado pelo chat na criação de conversas (§4.1).
- Stateless, 2 réplicas (`auth-1`, `auth-2`) atrás do Nginx. Sua indisponibilidade
  **não** derruba conversas em andamento (§10.1).

Contrato das rotas: `docs/architecture.md` §7.1. Fora do escopo: conhecer conversas ou
mensagens, sessões server-side, recuperação de senha, troca de username, exclusão de conta.
