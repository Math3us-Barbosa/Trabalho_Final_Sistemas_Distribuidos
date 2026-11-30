# CLAUDE.md

## O projeto

Sistema de chat distribuído em tempo real — trabalho final de Sistemas Distribuídos
(CEFET-MG, 2026/1, Profa. Michelle Hanne), em trio. Conversas privadas (1:1) e em
grupo (1:N) sobre dois microsserviços independentes e replicados: `auth-service`
(usuários e JWT, PostgreSQL) e `chat-service` (conversas e mensagens, MongoDB em
replica set, Socket.IO). Um gateway Nginx faz o balanceamento de carga de HTTP e
WebSocket e serve a SPA React; o Redis Pub/Sub é o backplane que entrega mensagens
entre instâncias do chat. Tudo em Docker Compose, com testes unitários, de
integração, E2E e de carga (≥ 100 usuários simultâneos e 20 grupos).

## Fonte da verdade

**`docs/architecture.md` é a fonte da verdade; o contrato da §7.1 não muda sem
atualizar o documento.**

Na prática:

- Antes de implementar qualquer coisa, leia a seção correspondente do documento.
  Ele traz as decisões já tomadas (AD-01 a AD-12), o modelo de dados (§5), os fluxos
  (§6) e o contrato de APIs e eventos (§7.1).
- Mudar uma rota, um payload, um nome de evento Socket.IO ou um campo persistido
  exige **editar a §7.1 (ou a §5) na mesma mudança**. O contrato é a fronteira entre
  as três frentes do trio (§16): alterá-lo em silêncio quebra o trabalho de outra pessoa.
- Divergência entre código e documento é um bug. Se o documento estiver errado,
  corrija o documento — não deixe os dois fora de sincronia.
- `docs/enunciado.md` é a transcrição do enunciado oficial: os requisitos nele
  **não se alteram**. Discordância entre enunciado e arquitetura vence o enunciado,
  e a arquitetura é ajustada. A única supressão feita no texto é a regra de
  modalidade do trabalho, registrada no próprio cabeçalho do arquivo: o trabalho
  é **em trio**, confirmado pela professora, e isso não é mais uma questão aberta.

## Convenções

- **Node.js LTS** em todo o projeto (serviços, frontend, testes, gerador de carga).
- **ESM** (`import`/`export`, `"type": "module"`), sem CommonJS.
- **JavaScript, sem TypeScript.** Decisão deliberada da AD-01: TypeScript foi
  considerado e descartado. A compensação pela ausência de tipagem estática é o
  contrato explícito da §7.1, a validação de entrada em toda fronteira (REST e
  WebSocket) e a suíte de testes — mantenha as três.
- **Vitest** como framework de testes, em todos os níveis de teste automatizado
  (com Supertest para HTTP e `socket.io-client` para integração). Playwright só no E2E.
- Configuração sempre por variável de ambiente (12-factor): nada de segredo ou URL
  no código. Toda variável nova entra no `.env.example`.
- Um serviço nunca acessa o banco do outro (AD-05). A única referência cruzada é o
  `userId` do JWT.

## Regra de conclusão

**Rode os testes antes de considerar qualquer tarefa pronta.** Nenhuma tarefa é
"pronta" com testes não executados, falhando ou pulados.

- Mudou código de um serviço: rode a suíte unitária dele.
- Mudou algo que atravessa serviços, o gateway ou o tempo real: rode também a
  integração contra o Compose.
- Teste quebrado por mudança intencional de comportamento: atualize o teste e diga
  o que mudou. Não comente nem pule teste para a suíte passar.
- Ao relatar a conclusão, diga o que rodou e o resultado. Se algo não foi executado,
  diga explicitamente que não foi.

## Comandos

Seção preenchida a cada fase, conforme as partes do sistema vão existindo.
Cada comando entra aqui no momento em que passa a funcionar de fato.

### Subir o ambiente

```bash
cp .env.example .env   # ajuste os segredos antes de qualquer uso real
docker compose up -d --build
docker compose ps      # todos os serviços devem ficar "healthy"
```

Sistema completo: camada de dados (`postgres`, `mongo-1..3`, `mongo-init`, `redis`),
2 réplicas do `auth-service`, 3 réplicas do `chat-service` (REST + WebSocket
multi-instância via `@socket.io/redis-adapter`, AD-07), o `gateway` Nginx e o
`frontend` (React + Vite, AD-10) — o próprio build de `gateway/Dockerfile` compila
o frontend num estágio e serve o resultado estático em `/`. **O gateway é a única
porta exposta ao host (`:80`)** — nenhum serviço de aplicação publica porta própria
(§11); acesse `http://localhost/` para a UI, e `http://localhost/api/...` /
`http://localhost/socket.io/...` para a API, nunca direto com uma réplica.

Frontend com tempo real ligado: Socket.IO autenticado pelo JWT, mensagem otimista
com reenvio por `clientMsgId`, dedup por `_id`, recuperação após reconexão (§6.6) e
o `instanceId` da sessão exibido discretamente no rodapé da lista de conversas.

Smoke test manual do fluxo completo (login → conectar → criar conversa → enviar →
receber), contra o ambiente de pé, pelo gateway:

```bash
cd chat-service && npm run smoke
```

### Desenvolvimento

Cada serviço roda com `npm install && npm start` dentro da sua pasta, contra as
dependências já de pé no Compose (`DATABASE_URL`, etc. do `.env`).

### Testes unitários

```bash
cd auth-service && npm test
cd chat-service && npm test
```

**auth-service** (§12.2): regras de cadastro (formato de username, unicidade, senha
mínima), hash/verificação de senha, login (correta/senha errada/inexistente), JWT
(emissão, verificação, expiração, adulteração), troca de senha, e o endpoint interno
recusando sem `X-Internal-Token` — unitários de lógica (repositório fake em memória)
e de camada HTTP (Supertest contra o Express app, sem Postgres real).

**chat-service** (§12.2): validação de membership; regras de criação de conversas
(canonicidade 1:1 via `pairKey`, grupo exige nome e ≥ 3 membros, ids inexistentes);
paginação do histórico (`before`/`after`/`limit`); failover do cliente interno do
auth entre `AUTH_INTERNAL_URLS` (réplica fora do ar, timeout, status de erro); envio
de mensagem (`message:send`, §6.3/§8) — identidade sempre do JWT (nunca do payload),
nenhum broadcast se a escrita falhar, reenvio pelo mesmo `clientMsgId` não duplica e
republica na sala; `conversation:new` + `socketsJoin` na criação de conversas (§6.4).
Tudo com repositórios/`io` fakes, sem Mongo, Redis nem Socket.IO reais.

### Testes de integração

```bash
docker compose up -d --build   # precisa do Compose completo de pé
cd chat-service && npm run test:integration
```

§12.3, contra o Compose real — nenhum mock: cadastro/login via gateway; dois
usuários conectados em instâncias diferentes do chat trocando mensagem pelo Redis
adapter, confirmada no histórico REST; criação de conversa com `auth-1` parado
(failover do cliente interno, religa `auth-1` no `finally`); casos negativos (token
inválido/ausente recusado no handshake, não-membro não lê nem envia).

Separado do `npm test` de propósito (vitest.config.js só inclui `test/unit`,
vitest.integration.config.js só `test/integration`) — precisa de infraestrutura real
e dispara `docker compose stop/start auth-1`, então não cabe no ciclo rápido de
"qualquer tarefa pronta" (CLAUDE.md acima). Rode sob demanda, como o próprio §12.5
já previa para a suíte de integração.

### Testes E2E

```bash
docker compose up -d --build   # precisa do Compose completo de pé (gateway inclusive)
cd e2e && npm install && npx playwright install chromium
npm test
```

§12.3, Playwright contra o Compose real pelo gateway (`http://localhost`), nenhum
mock: conversa privada com 2 navegadores (cadastro/login pela UI, A cria e envia, B
vê chegar sem reload) e grupo com 3 (A cria com nome + B e C buscados no diretório,
mensagem chega aos dois). Cada spec roda duas vezes — projeto `desktop` e projeto
`mobile` (`playwright.config.js`) — sem duplicar código; é isso que evidencia a
responsividade (RF-06). `mobile` usa um device Android (Chromium), não iPhone/WebKit,
porque só o Chromium está instalado neste ambiente — ainda cobre viewport estreito.

### Teste de carga e estudos de caso

```bash
docker compose up -d --build            # cenário-base
# ou, para o CE-2 (limite de CPU nas réplicas do chat):
docker compose -f docker-compose.yml -f compose.loadtest.yml up -d --build

cd loadtest && npm install
npm run seed   # 100 usuários (lt_001.._100), 20 grupos (regra §12.4), 50 privadas
npm run run    # login -> conexões WS -> 3 min de regime -> verificação final
npm run report # tabelas (report.md) + PNGs em results/run-<timestamp>/
```

AD-12, §4.4, §12.4: gerador próprio (`socket.io-client` + `fetch`), roda num único
processo (mesmo relógio para medir latência de entrega). `TARGET_URL` configurável
para rodar de outra máquina. Divergência achada e corrigida: os usernames de exemplo
do §12.4 (`lt-001`) usam hífen, inválido pela regra de formato já implementada no
auth-service (§5.1, só `[a-z0-9_]`) — o gerador usa `lt_001` (underscore).

Ensaio curto com 10 usuários: login 10/10, conexões 10/10, 84 mensagens (0 erros),
taxa de entrega 100% (173/173), 0 divergências no Mongo.

**Cenário completo rodado** (100 usuários, 20 grupos, 50 privadas, 3 min de regime,
nesta mesma máquina — sem o notebook separado que a AD-12 recomenda):
- login 100/100, conexões 100/100, **0% de erro** em 5767 envios;
- **taxa de entrega 100% (46495/46495)**, 0 divergências nas 70 conversas verificadas
  no Mongo via REST;
- conexões por instância do chat: 34/33/33 (match com a previsão do CE-1, §12.4:
  "≈ 33/33/34"); requisições de auth exatamente 311/311 (round-robin perfeito);
- latência de entrega: **p50 6.8ms**, mas p95 674ms e p99 1468ms (máx. ~3s) — causa
  conhecida: gerador e sistema medido disputando CPU na mesma máquina, exatamente o
  que a AD-12 avisa. Refazer numa máquina separada antes de usar esses números no
  relatório final.

Estudos de caso CE-1/CE-2/CE-3 (análise formal dos resultados, gráficos comparativos
entre 1/2/3 réplicas com `compose.loadtest.yml`) ainda não feitos — é o que falta do
marco 5.

### Lint
_(a preencher ao configurar o CI)_

### Lint
_(a preencher ao configurar o CI)_
