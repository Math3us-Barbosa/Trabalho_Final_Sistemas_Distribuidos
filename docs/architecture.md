# Arquitetura — Sistema de Chat Distribuído

**Disciplina:** Sistemas Distribuídos (CEFET-MG) — 2026/1 — Profa. Michelle Hanne
**Modalidade:** Trabalho em trio (3 integrantes), confirmado pela professora
**Status do documento:** Especificação arquitetural **v2**, aprovada para implementação (nenhum código foi escrito ainda)

### Histórico de revisões

| Versão | Mudanças |
|---|---|
| v1 | Especificação original, escrita sobre o enunciado de um semestre anterior (carga de 10 usuários, relatório de 5 páginas). |
| v2 | Revisão para o enunciado 2026/1: carga de **100 usuários e 20 grupos**, relatório de **10 páginas**, novo requisito de **Replicação e Balanceamento**, definição mais forte de alta disponibilidade, criação de grupos explícita e equipe de 3 pessoas. Inclui: MongoDB em **replica set** (AD-11), ferramenta de carga própria com medição de latência de entrega (AD-12), salas por usuário para ingresso em conversas entre instâncias, chamada interna chat→auth com failover, endpoint interno protegido, envio idempotente, recuperação após reconexão, contrato de APIs (§7.1), matriz de falhas (§10.1), testes E2E com Playwright, limites de CPU para o estudo de escalabilidade e divisão do trabalho no trio (§16). |

---

## 1. Visão Geral

O sistema é uma **plataforma de chat em tempo real** com conversas privadas (1:1) e em grupo (1:N). É construído como uma arquitetura distribuída com:

- dois microsserviços independentes e replicados;
- um gateway com balanceamento de carga;
- persistência poliglota, com o banco de mensagens replicado;
- um backplane de mensagens para entrega em tempo real entre múltiplas instâncias.

O princípio norteador continua sendo: **a menor arquitetura que atende 100% dos requisitos do enunciado**. Cada componente existe porque um requisito o exige. A v2 adicionou componentes **apenas** onde o enunciado novo passou a exigir (replicação de dados e alta disponibilidade sob falha de componentes).

### Componentes

| Componente | Papel | Tecnologia | Réplicas |
|---|---|---|---|
| Frontend (SPA) | Interface de chat responsiva | React + Vite (build estático) | servido pelo gateway |
| Gateway / Load Balancer | Ponto único de entrada, roteamento, balanceamento HTTP e WebSocket, serve o frontend | Nginx (≥ 1.27.3) | 1 |
| `auth-service` | Ciclo de vida do usuário, login, emissão de JWT, diretório de usuários | Node.js + Express | 2 |
| `chat-service` | Conversas, grupos, mensagens, persistência, entrega em tempo real | Node.js + Express + Socket.IO | 3 (escalável; 1–3 nos experimentos) |
| Banco de usuários | Persistência de usuários | PostgreSQL | 1 |
| Banco de mensagens | Persistência de conversas e mensagens | MongoDB **replica set** | 3 nós (1 primário + 2 secundários) |
| Backplane de tempo real | Propagação de eventos entre instâncias do chat | Redis (Pub/Sub) | 1 |

Todos os componentes são gratuitos e open source, executados em containers Docker orquestrados por Docker Compose.

### Diagrama de topologia

```mermaid
flowchart LR
    subgraph Clientes
        B1[Navegador A]
        B2[Navegador B]
    end
    subgraph Compose["Docker Compose — rede interna"]
        GW["Nginx<br/>gateway + LB + frontend estático"]
        subgraph Auth["auth-service (stateless, 2 réplicas)"]
            A1[auth-1]
            A2[auth-2]
        end
        subgraph Chat["chat-service (stateless, 3 réplicas)"]
            C1[chat-1]
            C2[chat-2]
            C3[chat-3]
        end
        PG[("PostgreSQL<br/>usuários")]
        subgraph RS["MongoDB replica set rs0"]
            M1[("mongo-1<br/>primário")]
            M2[("mongo-2<br/>secundário")]
            M3[("mongo-3<br/>secundário")]
        end
        RD[("Redis<br/>Pub/Sub")]
    end
    B1 -->|HTTP + WebSocket| GW
    B2 -->|HTTP + WebSocket| GW
    GW -->|"/api/auth/*"| A1 & A2
    GW -->|"/api/chat/* e /socket.io/*"| C1 & C2 & C3
    A1 & A2 --> PG
    C1 & C2 & C3 --> RS
    M1 -.->|replicação| M2 & M3
    C1 & C2 & C3 <--> RD
    Chat -.->|"/internal/users/batch<br/>(só na criação de conversas, com failover)"| Auth
```

---

## 2. Requisitos (extraídos do enunciado 2026/1)

### 2.1 Funcionais

| ID | Requisito |
|---|---|
| RF-01 | Ciclo de vida do usuário: cadastro, login/senha (autenticação), troca de senha |
| RF-02 | Troca de mensagens privadas (1:1) |
| RF-03 | Troca de mensagens 1:N com **criação de grupos** |
| RF-04 | Persistência de nome do grupo, participantes, data/hora e conteúdo das mensagens (histórico) |
| RF-05 | Entrega de mensagens em tempo real (push), com baixa latência |
| RF-06 | Interface responsiva com lista de conversas e área de visualização/envio de mensagens |

### 2.2 Não funcionais

| ID | Requisito |
|---|---|
| RNF-01 | Arquitetura claramente distribuída |
| RNF-02 | Mínimo de dois microsserviços independentes (Autenticação/Usuário e Mensagens/Chat) |
| RNF-03 | Comunicação push e persistente (WebSockets ou equivalente) |
| RNF-04 | Ao menos um banco de dados (recomendação: relacional p/ usuários, NoSQL p/ mensagens) |
| RNF-05 | Alta disponibilidade: o serviço continua **mesmo com falha de um ou mais componentes** |
| RNF-06 | Escalabilidade horizontal: adicionar servidores para atender mais usuários e mensagens |
| RNF-07 | **Replicação** (réplicas atualizadas) e **balanceamento de carga** eficaz |
| RNF-08 | Testes unitários, de integração e de carga (**≥ 100 usuários simultâneos e 20 grupos**) |
| RNF-09 | Relatório técnico (**máx. 10 páginas**, com URL do repositório) e apresentação em sala |

A Seção 15 apresenta a matriz de rastreabilidade requisito → solução.

---

## 3. Decisões Arquiteturais (ADRs)

Cada decisão segue o formato: contexto → decisão → alternativas consideradas → justificativa → trade-offs aceitos.

### AD-01 — Runtime e linguagem: Node.js (JavaScript)

- **Contexto:** o enunciado deixa a linguagem livre. O requisito dominante é comunicação em tempo real via WebSocket. A equipe tem 3 pessoas trabalhando em paralelo em backend, frontend e testes.
- **Decisão:** Node.js (versão LTS) com JavaScript moderno (ESM) nos dois serviços, no frontend e nos scripts de teste.
- **Alternativas:** Python (FastAPI + websockets), Java (Spring Boot + STOMP), Go (gorilla/websocket).
- **Justificativa:**
  - O modelo de I/O assíncrono orientado a eventos do Node.js é o encaixe natural para muitas conexões WebSocket persistentes com baixo custo por conexão.
  - **Uma única linguagem em todo o projeto.** Qualquer integrante consegue revisar e corrigir o código de outra frente, o que reduz gargalos de conhecimento no trio.
  - O ecossistema Socket.IO (AD-06) é nativo do Node e resolve os problemas mais difíceis do trabalho.
- **Trade-offs:** JavaScript sem tipagem estática aumenta o risco de erros em runtime. Mitigação: contrato de APIs explícito (§7.1), validação de entrada nas fronteiras e a suíte de testes. TypeScript foi considerado e descartado: adicionaria etapa de build e fricção sem benefício proporcional neste escopo.

### AD-02 — Exatamente dois microsserviços + gateway

- **Contexto:** o enunciado exige no mínimo dois serviços, com responsabilidades já definidas.
- **Decisão:** exatamente dois serviços de negócio (`auth-service` e `chat-service`), mais um gateway Nginx de infraestrutura. Nenhum serviço adicional (notificações, presença, histórico etc.).
- **Alternativas:** separar um terceiro serviço de "histórico/consulta" ou de "presença".
- **Justificativa:** o corte Autenticação × Chat é o que o enunciado pede e tem fronteira de domínio limpa (identidade × conversação). Também permite políticas de escala diferentes: o chat escala por conexões, o auth por requisições. Mais serviços significam mais containers, mais integração e mais testes, sem requisito que os justifique. O terceiro integrante agrega mais valor em frontend, testes e estudos de caso do que em um terceiro serviço.
- **Trade-offs:** o `chat-service` concentra REST de conversas/histórico e WebSocket no mesmo processo. Aceitável: as duas cargas compartilham o mesmo modelo de dados, e escala conjunta é suficiente no escopo acadêmico.

### AD-03 — Comunicação cliente ↔ serviços: REST + WebSocket, atrás de um único origin

- **Contexto:** o frontend precisa de operações requisição-resposta (login, histórico, criação de conversas) e de push em tempo real.
- **Decisão:** REST/JSON para operações requisição-resposta. WebSocket (via Socket.IO) exclusivamente para o tráfego em tempo real (envio e recebimento de mensagens, aviso de conversa nova). Todo o tráfego entra pelo gateway em um único origin, com roteamento por prefixo de caminho:
  - `/api/auth/*` → auth;
  - `/api/chat/*` e `/socket.io/*` → chat;
  - demais caminhos → frontend estático.
- **Alternativas:** tudo via WebSocket (inclusive login e histórico); GraphQL; SSE para o push.
- **Justificativa:** REST é trivial de testar (unitário e integração) e de demonstrar. O WebSocket fica reservado ao que de fato exige push. O origin único elimina CORS por completo, e uma classe inteira de bugs de integração desaparece.
- **Trade-offs:** com dois canais (REST + WS), o cliente precisa correlacionar estado entre eles (ex.: mensagem recebida via WS pertence a uma conversa carregada via REST). Custo baixo e localizado no frontend; a regra de deduplicação está na §8.

### AD-04 — Autenticação stateless com JWT assinado

- **Contexto:** o `chat-service` precisa autenticar cada conexão e cada mensagem, mas não pode depender do `auth-service` a cada operação. Isso criaria acoplamento, um ponto único de falha e um gargalo no caminho quente.
- **Decisão:**
  - O `auth-service` emite **JWT assinado (HS256)** no login, com `sub` (= `userId`), `username` e expiração configurável (padrão: 24h).
  - Senhas armazenadas com **bcrypt** (custo 10), usando o pacote **nativo `bcrypt`**, e não `bcryptjs`. O nativo executa o hash no thread pool do libuv; o JS puro bloquearia o event loop durante o login em massa do teste de carga.
  - O `chat-service` **valida o JWT localmente** com o segredo compartilhado (variável de ambiente), tanto no handshake do WebSocket quanto nas rotas REST. Nenhuma chamada de rede ao auth no caminho de mensagens.
  - A identidade do remetente de qualquer mensagem vem **sempre do token**, nunca do payload do cliente.
- **Alternativas:** sessões server-side com store compartilhado (Redis); validação por chamada síncrona ao auth a cada requisição; RS256 com JWKS.
- **Justificativa:** JWT stateless é o que torna os dois serviços **horizontalmente escaláveis sem sessão fixa (sticky)**. Também mantém o chat funcionando com o auth fora do ar: usuários já logados continuam conversando (argumento direto de alta disponibilidade, §10.1). HS256 com segredo compartilhado é suficiente entre dois serviços do mesmo dono; RS256/JWKS só compensa com muitos consumidores de token.
- **Trade-offs:** tokens emitidos não podem ser revogados antes de expirar. O logout é apenas client-side, e a troca de senha não invalida tokens já emitidos. Aceito e documentado (§14). Não haverá refresh token: a expiração de 24h cobre a demonstração.

### AD-05 — Persistência poliglota com banco por serviço: PostgreSQL (usuários) + MongoDB (mensagens)

- **Contexto:** o enunciado recomenda relacional para usuários e NoSQL para mensagens, "para otimizar a velocidade de escrita/leitura do chat". Microsserviços pedem dados isolados por serviço.
- **Decisão:** cada serviço é dono exclusivo do seu banco (*database per service*): `auth-service` → PostgreSQL; `chat-service` → MongoDB. Nenhum serviço acessa o banco do outro, em nenhuma hipótese.
- **Alternativas:** (a) um único PostgreSQL com um database por serviço, com menos infraestrutura; (b) MongoDB para tudo; (c) SQLite para usuários.
- **Justificativa:**
  - Usuários são dados estruturados com invariantes fortes (unicidade de username, integridade), território natural do relacional.
  - Mensagens são um fluxo *append-only* de documentos lidos por conversa em ordem temporal. O modelo de documentos do MongoDB atende sem impedância, com escrita barata.
  - Segue exatamente a recomendação do enunciado e materializa o isolamento de dados entre serviços, o argumento central de "microsserviços de verdade" no relatório.
- **Trade-offs:** dois sistemas de banco para operar e popular em dev/teste. Não há transações entre serviços, e elas são desnecessárias: nenhuma operação de negócio atravessa os dois bancos atomicamente. A referência cruzada é apenas o `userId` imutável carregado no JWT.

### AD-06 — Socket.IO sobre WebSocket, com salas por conversa e por usuário

- **Contexto:** implementar WebSocket "cru" exige resolver na mão: multiplexação de eventos, reconexão automática, heartbeat/detecção de queda, agrupamento de sockets e, o mais difícil, broadcast e gestão de salas entre múltiplas instâncias.
- **Decisão:** Socket.IO (v4) como camada de tempo real, com dois tipos de sala:
  - **`conv:<conversationId>`:** uma por conversa, recebe as mensagens.
  - **`user:<userId>`:** uma por usuário, contendo todos os sockets daquele usuário (várias abas, várias instâncias). É usada para avisar de conversas novas e para **fazer os sockets do usuário entrarem em uma sala nova, esteja ele conectado em qualquer instância** (§6.4).

  O transporte é **restrito a WebSocket puro** (`transports: ["websocket"]` no cliente e no servidor, sem fallback de long-polling).
- **Alternativas:** biblioteca `ws` pura; SSE + POST; MQTT/RabbitMQ para entrega ao cliente.
- **Justificativa:**
  - Socket.IO entrega pronto exatamente o conjunto de problemas do trabalho.
  - As salas mapeiam 1:1 para conversas: o mesmo mecanismo serve mensagens privadas e grupos (RF-02 e RF-03 com o mesmo código).
  - A reconexão automática dá robustez à demonstração.
  - Com o adaptador Redis (AD-07), operações como `io.to(sala).emit(...)` e `io.in("user:X").socketsJoin("conv:Y")` **funcionam entre instâncias** sem código de coordenação próprio.
- **Trade-offs:**
  - É um protocolo próprio sobre WebSocket: o cliente precisa da lib Socket.IO, o que é irrelevante aqui, pois controlamos o frontend.
  - Desabilitar o long-polling remove a necessidade de sessão fixa no balanceador (AD-08), ao custo de não atender redes que bloqueiam WebSocket, o que é irrelevante no contexto da disciplina.
  - O recurso nativo *connection state recovery* do Socket.IO **não** é usado, porque não é suportado pelo adaptador Redis Pub/Sub clássico. A recuperação após queda é feita pela API de histórico (§6.6), mais simples e independente de adaptador.

### AD-07 — Redis Pub/Sub como backplane de tempo real entre instâncias

- **Contexto:** este é **o problema distribuído central do trabalho**. Com N instâncias do chat atrás do balanceador, o usuário A pode estar na instância 1 e o usuário B na instância 2. Sem coordenação, a mensagem de A nunca chega a B.
- **Decisão:** Redis com o adaptador oficial do Socket.IO, **`@socket.io/redis-adapter`**. Cada instância publica os eventos de sala no Redis, e todas as instâncias inscritas entregam aos seus sockets locais.
- **Alternativas:** RabbitMQ/Kafka como broker; comunicação direta instância a instância (malha); instância única "grande" (sem backplane); `@socket.io/redis-streams-adapter`.
- **Justificativa:** Pub/Sub efêmero é a semântica exata necessária. A durabilidade já é garantida pelo MongoDB **antes** do broadcast (§8), então o broker não precisa persistir nada. Redis é o componente mais leve que resolve isso, e o adaptador oficial elimina todo o código de coordenação. Kafka/RabbitMQ trariam garantias (e complexidade operacional) que o design tornou desnecessárias.
- **Trade-offs:**
  - Redis Pub/Sub é *fire-and-forget*. Se uma instância cair no exato instante do broadcast, seus clientes perdem o push, mas **não a mensagem**: ela está no banco e é recuperada na reconexão (§6.6).
  - Redis único é ponto único de falha do **tempo real entre instâncias**, não da persistência (§10.1, §14).

### AD-08 — Nginx como gateway, balanceador de carga e servidor do frontend

- **Contexto:** é preciso um ponto único de entrada que balanceie HTTP e WebSocket entre réplicas e sirva a SPA.
- **Decisão:** um Nginx na borda acumulando três papéis:
  1. servir o build estático do frontend;
  2. proxy reverso com balanceamento *round-robin* para as réplicas de auth e chat (REST), com `proxy_next_upstream` (tenta outra réplica em erro/timeout);
  3. upgrade de conexões WebSocket com balanceamento por menor número de conexões (`least_conn`) para as réplicas do chat, com timeouts longos.

  O Nginx também registra no log de acesso a réplica que atendeu cada requisição (`$upstream_addr`), como evidência do balanceamento. Os upstreams usam `zone` + `server <host> resolve` com o DNS interno do Docker (`resolver 127.0.0.11 valid=10s`). Assim, se um container reinicia com outro IP, o Nginx passa a usar o IP novo em vez de continuar enviando tráfego ao antigo.
- **Alternativas:** Traefik (descoberta automática de containers); HAProxy; balanceador embutido do Docker (DNS round-robin).
- **Justificativa:** Nginx é o padrão da indústria, tem suporte a WebSocket maduro, e a configuração inteira cabe em poucas dezenas de linhas legíveis, fácil de explicar na apresentação. Como o transporte é WebSocket puro (AD-06) e os serviços são stateless (AD-04), **não é necessária sessão fixa**: qualquer requisição pode ir a qualquer réplica, a forma mais limpa de demonstrar o balanceamento exigido.
- **Trade-offs:**
  - A lista de réplicas é estática na configuração (sem descoberta dinâmica de serviço). Suficiente porque a topologia do Compose é conhecida.
  - O parâmetro `resolve` no upstream exige Nginx open source ≥ 1.27.3. *Validar no início da implementação.* Plano B: IPs fixos por container na rede do Compose (`ipv4_address`).
  - O Nginx é ponto único de falha, limitação aceita (§14).

### AD-09 — Docker Compose como infraestrutura (não Kubernetes)

- **Contexto:** cerca de 12 containers precisam subir juntos, em rede interna, com dependências ordenadas, em qualquer máquina (incluindo a da apresentação).
- **Decisão:** Docker + Docker Compose, com healthchecks, política de reinício automático e **limites de CPU por container** (usados no estudo de escalabilidade, §12.4). As réplicas são declaradas explicitamente (`auth-1`, `auth-2`, `chat-1`…`chat-3`, `mongo-1`…`mongo-3`), para que o balanceador as referencie e para facilitar os experimentos de derrubar instâncias.
- **Alternativas:** Kubernetes (kind/minikube); Docker Swarm; processos locais sem containers; VMs.
- **Justificativa:** Compose entrega tudo o que os requisitos pedem (múltiplas instâncias, rede isolada, DNS interno, reinício automático, reprodutibilidade com um comando) com uma fração da complexidade de Kubernetes. Kubernetes deslocaria esforço do domínio (chat distribuído) para infraestrutura, sem pontos extras no enunciado.
- **Trade-offs:** Compose roda em um único host, então a distribuição é lógica (processos e redes isolados), não física. Argumento para o relatório: a arquitetura é agnóstica ao host, e os mesmos containers e configuração rodariam em hosts separados sem mudança de código. Evolução opcional, se sobrar tempo: Docker Swarm nos notebooks do trio (§14).

### AD-10 — Frontend: React + Vite, SPA estática

- **Contexto:** exige-se interface responsiva com lista de conversas e área de visualização/envio de mensagens, atualizada em tempo real.
- **Decisão:** SPA em React (Vite como bundler), build estático servido pelo Nginx. Estilização com CSS moderno (flexbox/grid + media queries), sem framework de UI pesado. Cliente Socket.IO para o tempo real.
- **Alternativas:** Vue/Svelte (equivalentes); HTML + JS vanilla; app com SSR.
- **Justificativa:** a UI de chat é essencialmente estado reativo (mensagens chegando por push precisam re-renderizar a conversa). O modelo de componentes do React resolve isso de forma direta e é a habilidade de frontend mais transferível. O build estático mantém o frontend fora do caminho de escala do backend.
- **Trade-offs:** React adiciona etapa de build, que o Vite torna trivial. Vanilla JS seria "menos dependência", mas gerenciar o estado do chat manualmente custaria mais do que o React inteiro.

### AD-11 — MongoDB em replica set de 3 nós *(novo na v2)*

- **Contexto:** o enunciado 2026/1 exige "réplicas atualizadas" e define alta disponibilidade como continuidade **mesmo com falha de um ou mais componentes**. Na v1, o MongoDB era instância única: sua queda derrubava o chat inteiro, já que nenhuma mensagem pode ser enviada sem ser persistida (§8).
- **Decisão:** MongoDB como **replica set `rs0` com 3 nós** (`mongo-1`, `mongo-2`, `mongo-3`), inicializado por um container *one-shot* (`mongo-init`) que executa `rs.initiate`. O `chat-service` conecta com:
  - `mongodb://mongo-1:27017,mongo-2:27017,mongo-3:27017/chat?replicaSet=rs0`;
  - **`writeConcern: majority`**: a escrita só é confirmada quando replicada na maioria dos nós;
  - `readPreference: primary`.

  O driver (mongoose) descobre o primário e faz o failover automaticamente.
- **Alternativas:** (a) manter instância única e documentar como limitação (v1); (b) replicar também o PostgreSQL (streaming replication + Patroni/repmgr); (c) replicar o Redis (Sentinel).
- **Justificativa:**
  - O banco de mensagens é o único componente de dados **no caminho quente** do chat. Replicá-lo elimina o ponto único de falha que mais afeta o usuário.
  - Replica set é recurso nativo do MongoDB, com custo baixo: três containers e uma string de conexão. O failover é automático, por eleição, em ~10–12 s.
  - Com `w: majority`, a regra "persistir antes de publicar" (§8) passa a significar "persistido em pelo menos 2 de 3 nós": uma mensagem confirmada sobrevive à queda do primário.
  - É um estudo de caso de resiliência forte para a apresentação: derrubar o primário com o sistema sob carga (§12.4, CE-3).
  - **Por que não o PostgreSQL:** sua queda afeta só cadastro, login, diretório e criação de conversas. Quem já está logado continua conversando (AD-04). Failover automático em Postgres exige ferramentas externas (Patroni/repmgr) com custo desproporcional.
  - **Por que não o Redis:** sua queda afeta só o push entre instâncias, sem perda de dados (§10.1).
- **Trade-offs:**
  - Três processos MongoDB na mesma máquina consomem memória. Mitigação: `--wiredTigerCacheSizeGB 0.25` em cada nó.
  - Durante a eleição (~10–12 s), as escritas falham. O cliente recebe erro no ack e reenvia com o mesmo `clientMsgId`, sem duplicar (§8).
  - `w: majority` aumenta um pouco a latência de escrita. O valor será medido nos estudos de caso.

### AD-12 — Gerador de carga próprio em Node.js *(novo na v2)*

- **Contexto:** o teste de carga precisa simular **≥ 100 usuários e 20 grupos** e provar escalabilidade e balanceamento. A métrica mais importante para "tempo real com baixa latência" é a **latência de entrega**: o tempo entre o envio por um cliente e o recebimento pelos **outros** membros da conversa.
- **Decisão:** um gerador de carga próprio (`loadtest/`), em Node.js com `socket.io-client` e `fetch`, que:
  - executa login concorrente;
  - abre as conexões WebSocket;
  - troca mensagens segundo um cenário configurável;
  - grava em CSV/JSON, por mensagem, os instantes de envio, ack e recebimento em cada destinatário, além da instância que atendeu cada conexão.

  Um script separado gera os gráficos a partir desses arquivos.
- **Alternativas:** Artillery; k6; JMeter.
- **Justificativa:**
  - Ferramentas genéricas medem bem o tempo de requisição/ack de quem envia, mas não a latência até **outro** cliente receber. Também não verificam se toda mensagem enviada chegou a todos os membros.
  - Pela experiência prévia, o motor Socket.IO embutido no Artillery cobria apenas o protocolo v2 e exigia plugin à parte para v4; o k6 não fala o protocolo Socket.IO.
  - Um script próprio de poucas centenas de linhas, na mesma linguagem do projeto, mede exatamente o que o relatório precisa.
  - Como o gerador roda num único processo, os timestamps de envio e recebimento usam o mesmo relógio, e a latência medida não sofre com diferença entre relógios.
- **Trade-offs:** é código a mais para escrever e manter, e não vem com relatórios prontos. Mitigação: o formato de saída é simples (CSV), e os gráficos são gerados por um script único.

---

## 4. Componentes em Detalhe

### 4.1 `auth-service`

**Responsabilidades (ciclo de vida do usuário):**
- Cadastro (username único + senha, armazenada com hash bcrypt).
- Login: verificação de credenciais e emissão de JWT.
- Consulta do próprio perfil (`/me`) e **troca de senha**.
- Diretório de usuários: listagem/busca para o frontend iniciar conversas.
- **Endpoint interno** de consulta em lote (`/internal/users/batch`), usado pelo `chat-service` na criação de conversas para resolver `userId` → `username`.
  - Fica fora do prefixo `/api/auth/`, portanto o gateway **não** o expõe.
  - Exige o cabeçalho `X-Internal-Token` (segredo compartilhado por variável de ambiente), como defesa em profundidade.
- Endpoint de saúde para healthcheck.

**Explicitamente fora do escopo:** qualquer conhecimento sobre conversas ou mensagens; sessões server-side; recuperação de senha por e-mail; troca de username (o design depende de o username ser imutável, §5.2); exclusão de conta (quebraria o histórico de conversas; caminho natural seria exclusão lógica, §14).

**Propriedades distribuídas:** totalmente stateless, com réplicas ilimitadas atrás do balanceador. A indisponibilidade do auth não derruba conversas em andamento (AD-04).

### 4.2 `chat-service`

**Responsabilidades:**
- **REST (com JWT):**
  - criação de conversas privadas (idempotente: retorna a existente) e de grupos (com nome e membros);
  - listagem das conversas do usuário;
  - histórico paginado de mensagens de uma conversa (para trás e para frente no tempo).
- **WebSocket (handshake autenticado por JWT):**
  - ao conectar, o socket entra na sala `user:<userId>` e nas salas `conv:<id>` de todas as conversas do usuário;
  - recebe o evento de envio de mensagem e valida que o remetente é membro da conversa;
  - **persiste no MongoDB (`w: majority`) e só então faz o broadcast** para a sala via adaptador Redis;
  - responde ao remetente com um ack contendo a mensagem persistida.
- **Chamada interna ao `auth-service`** (REST, em lote) apenas na criação de conversas.
  - Recebe a lista de réplicas por variável de ambiente (`AUTH_INTERNAL_URLS=http://auth-1:3000,http://auth-2:3000`).
  - Tenta as réplicas em ordem aleatória, com timeout de 2 s e **failover para a próxima** em caso de erro.
  - Não depende do Nginx nem de uma réplica específica.
- **Identificação da instância** (`INSTANCE_ID`, o hostname do container), anexada aos logs e ao evento `session` enviado ao cliente na conexão. É a evidência objetiva do balanceamento.

**Explicitamente fora do escopo:** senhas e emissão de tokens; edição/apagamento de mensagens; recibos de leitura; indicador de digitação; presença online; administração de grupos após a criação (§14).

**Propriedades distribuídas:** stateless quanto a dados (tudo no MongoDB). O único estado em memória são as conexões WebSocket vivas, que são recuperáveis: se a instância cai, o cliente reconecta via balanceador a outra réplica, reentra nas salas e busca o que perdeu (§6.6).

### 4.3 Gateway (Nginx)

| Caminho | Destino | Balanceamento |
|---|---|---|
| `/` (demais caminhos) | arquivos estáticos do frontend | — |
| `/api/auth/*` | `auth-1`, `auth-2` | round-robin + `proxy_next_upstream` |
| `/api/chat/*` | `chat-1`…`chat-3` | round-robin + `proxy_next_upstream` |
| `/socket.io/*` | `chat-1`…`chat-3`, com upgrade WebSocket | `least_conn`, timeouts longos |
| `/internal/*` | **bloqueado** (não roteado) | — |

Healthchecks passivos (`max_fails`/`fail_timeout`): uma réplica que falha é retirada temporariamente da rotação. O log de acesso inclui `$upstream_addr`. É a **única porta exposta** do sistema.

### 4.4 Gerador de carga (`loadtest/`)

Fora do caminho de produção. Composto por:
- `seed`: cria os usuários e as conversas do cenário via API pública, para exercitar o caminho real;
- `run`: executa o cenário e grava as métricas;
- `report`: gera tabelas e gráficos.

Detalhes em §12.4.

---

## 5. Modelo de Dados

### 5.1 PostgreSQL (propriedade exclusiva do `auth-service`)

**Tabela `users`**

| Campo | Tipo lógico | Observações |
|---|---|---|
| `id` | UUID (chave primária) | referência estável usada no JWT e nos documentos do chat |
| `username` | texto, **único**, indexado | identificador visível; 3–30 caracteres `[a-z0-9_]`; imutável |
| `password_hash` | texto | bcrypt (custo 10) |
| `created_at` | timestamp | auditoria |
| `updated_at` | timestamp | atualizado na troca de senha |

### 5.2 MongoDB (propriedade exclusiva do `chat-service`)

**Coleção `conversations`**

| Campo | Tipo lógico | Observações |
|---|---|---|
| `_id` | ObjectId | identifica a sala `conv:<_id>` |
| `type` | `private` \| `group` | o mesmo modelo cobre RF-02 e RF-03 |
| `name` | texto (1–50) | **nome do grupo** (obrigatório em grupos; ausente em privadas, que exibem o nome do outro membro) |
| `members` | lista de `{ userId, username }` | **usuários participantes**; usernames desnormalizados na criação (resolvidos via auth). Grupos: mínimo 3 membros, incluindo o criador |
| `pairKey` | texto | apenas privadas: `"<menorUserId>:<maiorUserId>"`, com **índice único parcial**. Garante no máximo uma conversa por par de usuários |
| `createdBy` | UUID | |
| `createdAt` | timestamp do servidor | **data/hora de criação do grupo** |

Índice adicional: `members.userId` (consulta "conversas do usuário" na conexão).

**Coleção `messages`**

| Campo | Tipo lógico | Observações |
|---|---|---|
| `_id` | ObjectId | identificador usado para deduplicação no cliente |
| `conversationId` | ObjectId | |
| `senderId` / `senderName` | UUID / texto | extraídos **do JWT**, nunca do payload |
| `content` | texto (1–2000) | **mensagem** (apenas texto no escopo do trabalho) |
| `clientMsgId` | UUID gerado pelo cliente | chave de **idempotência** do envio |
| `createdAt` | timestamp do servidor | **data/hora** da mensagem; base da ordenação e da paginação |

Índices:
- `(conversationId, createdAt, _id)`: atende as consultas quentes "últimas N mensagens antes de T" (abrir conversa) e "mensagens depois de T" (recuperação após reconexão).
- `(senderId, clientMsgId)` **único**: um reenvio da mesma mensagem não gera duplicata (§8).

**Sobre a desnormalização de usernames:** mensagens e membros carregam o username copiado no momento do evento. Como o username é imutável (§4.1), a cópia nunca fica obsoleta, e desnormalizar elimina qualquer consulta cruzada entre serviços no caminho de leitura.

---

## 6. Fluxos Principais

### 6.1 Cadastro e login
1. O frontend envia as credenciais ao `auth-service` via gateway.
2. Cadastro: valida o formato e a unicidade do username e armazena o hash bcrypt.
3. Login: confere o hash e emite o JWT. O frontend o guarda em `localStorage` e o anexa a todas as chamadas REST (`Authorization: Bearer`) e ao handshake WebSocket (`auth: { token }`).

### 6.2 Estabelecimento da sessão em tempo real
1. Com o JWT, o frontend abre a conexão Socket.IO via gateway, e o balanceador (`least_conn`) escolhe uma réplica do chat.
2. A réplica valida o JWT localmente (sem chamar o auth) e coloca o socket na sala `user:<userId>`. Em seguida, consulta as conversas do usuário no MongoDB e coloca o socket nas salas `conv:<id>`.
3. A réplica emite `session { userId, instanceId }`, a evidência de balanceamento exibida discretamente na UI e registrada pelo gerador de carga.

### 6.3 Envio de mensagem (1:1 e grupo, mesmo fluxo)

```mermaid
sequenceDiagram
    participant A as Cliente A<br/>(conectado à chat-1)
    participant C1 as chat-1
    participant DB as MongoDB rs0<br/>(primário + secundários)
    participant R as Redis Pub/Sub
    participant C2 as chat-2
    participant B as Cliente B<br/>(conectado à chat-2)
    A->>C1: message:send {conversationId, content, clientMsgId}
    C1->>C1: identidade via JWT + valida membership e conteúdo
    C1->>DB: insert com writeConcern majority (1)
    DB-->>C1: ok (replicado em ≥ 2 nós)
    C1->>R: publica message:new na sala conv:ID (2)
    C1-->>A: ack {ok, message} + message:new aos sockets locais da sala
    R-->>C2: propaga às demais instâncias
    C2-->>B: message:new aos sockets locais da sala
```

A ordem **(1) persistir → (2) publicar** é deliberada (§8). O grupo (1:N) não tem fluxo próprio: a sala da conversa entrega a todos os membros conectados, sejam 2 ou 50.

Se a escrita falhar (ex.: eleição de primário em andamento), o ack retorna `{ ok: false }` e **nada é publicado**. O cliente reenvia com o mesmo `clientMsgId`.

### 6.4 Criação de conversa (privada ou grupo)

```mermaid
sequenceDiagram
    participant F as Frontend (criador)
    participant C as chat-N
    participant AU as auth-1 / auth-2
    participant DB as MongoDB rs0
    participant R as Redis (adaptador)
    participant O as Instâncias com sockets dos membros
    F->>C: POST /api/chat/conversations/group {name, memberIds}
    C->>AU: POST /internal/users/batch {ids} (failover entre réplicas)
    AU-->>C: [{id, username}]
    C->>DB: insert conversation (writeConcern majority)
    C->>R: io.in(user:MEMBRO).socketsJoin(conv:ID)
    R-->>O: cada instância coloca seus sockets locais na sala
    C->>R: emit conversation:new para user:MEMBRO
    R-->>O: entrega conversation:new aos membros conectados
    C-->>F: 201 {conversation}
```

1. O frontend consulta o diretório de usuários no `auth-service` e envia ao `chat-service` os `userId`s dos membros (e o nome, se for grupo).
2. O `chat-service` resolve os usernames pela chamada interna ao `auth-service`, a única comunicação síncrona entre serviços, fora do caminho quente. IDs inexistentes resultam em `400`.
3. O documento da conversa é criado. Para privadas, se o `pairKey` já existir, a conversa existente é retornada (idempotência).
4. **Ingresso na sala em todas as instâncias:** `io.in("user:<membro>").socketsJoin("conv:<id>")`. Com o adaptador Redis, cada instância coloca na sala os sockets locais daquele usuário, não importa onde o criador esteja conectado.
5. Os membros conectados recebem `conversation:new`, e a conversa aparece na lista sem recarregar a página.

### 6.5 Carregamento de histórico
Ao abrir uma conversa, o frontend pede via REST as últimas 50 mensagens (`?before=<cursor>&limit=50`). A rolagem para cima pagina para trás. Mensagens subsequentes chegam por push e são anexadas à mesma lista.

### 6.6 Reconexão e recuperação de lacunas
1. A instância cai, ou a rede oscila. O cliente Socket.IO reconecta sozinho, e o balanceador o direciona a uma réplica viva.
2. A nova réplica revalida o JWT e recoloca o socket nas salas `user:` e `conv:` (§6.2).
3. No evento de reconexão, o cliente:
   - recarrega a lista de conversas (pode ter perdido um `conversation:new`);
   - para cada conversa já carregada, busca `?after=<createdAt da última mensagem conhecida>`.
4. Mensagens já presentes são descartadas pelo `_id` (deduplicação). Mensagens pendentes de envio (sem ack) são reenviadas com o mesmo `clientMsgId`.

---

## 7. Comunicação entre Componentes

| De → Para | Canal | Natureza | Quando |
|---|---|---|---|
| Frontend → auth | REST/JSON via gateway | síncrona | cadastro, login, perfil, troca de senha, diretório |
| Frontend → chat | REST/JSON via gateway | síncrona | conversas, histórico |
| Frontend ↔ chat | WebSocket (Socket.IO) via gateway | assíncrona, persistente, full-duplex | mensagens e avisos em tempo real |
| chat → auth | REST interno direto às réplicas (rede do Compose), com failover | síncrona, fora do caminho quente | resolução de usernames na criação de conversas |
| auth → chat | **inexistente em runtime** | acoplamento apenas pelo contrato do JWT | — |
| chat ↔ chat | Redis Pub/Sub (adaptador Socket.IO) | assíncrona, fire-and-forget | broadcast e operações de sala entre instâncias |
| chat → MongoDB | driver, replica set | síncrona, `w: majority` | toda escrita e leitura de conversas e mensagens |

A integração central auth ↔ chat é **criptográfica, não de rede**: o token assinado é o contrato. A chamada interna em lote complementa essa integração e exercita a comunicação serviço a serviço no teste de integração, sem criar dependência de disponibilidade no caminho de mensagens.

### 7.1 Contrato de APIs e eventos

Este contrato é a base para o trio trabalhar em paralelo (§16): o frontend pode ser desenvolvido contra ele antes de o backend ficar pronto.

**`auth-service` (público, via `/api/auth`)**

| Método e rota | Entrada | Saída |
|---|---|---|
| `POST /api/auth/register` | `{ username, password }` | `201 { id, username }`; `409` se o username existir; `400` se inválido |
| `POST /api/auth/login` | `{ username, password }` | `200 { token, user: { id, username } }`; `401` |
| `GET /api/auth/me` | JWT | `200 { id, username, createdAt }` |
| `PUT /api/auth/me/password` | JWT + `{ currentPassword, newPassword }` | `204`; `401` se a senha atual estiver errada |
| `GET /api/auth/users?search=` | JWT | `200 [{ id, username }]` (máx. 20) |
| `GET /api/auth/health` | — | `200 { status, instanceId }` |

**`auth-service` (interno, não exposto pelo gateway)**

| Método e rota | Entrada | Saída |
|---|---|---|
| `POST /internal/users/batch` | header `X-Internal-Token` + `{ ids: [...] }` | `200 [{ id, username }]` |

**`chat-service` (REST, via `/api/chat`, todas com JWT)**

| Método e rota | Entrada | Saída |
|---|---|---|
| `GET /api/chat/conversations` | — | `200 [conversation]`, ordenadas pela última atividade |
| `POST /api/chat/conversations/private` | `{ userId }` | `201` (nova) ou `200` (existente) `{ conversation }` |
| `POST /api/chat/conversations/group` | `{ name, memberIds }` | `201 { conversation }` |
| `GET /api/chat/conversations/:id/messages` | `?before=` ou `?after=` (ISO), `&limit=` (≤ 100) | `200 [message]`; `403` se não for membro |
| `GET /api/chat/health` | — | `200 { status, instanceId, mongo, redis }` |

**`chat-service` (Socket.IO)**

| Evento | Direção | Payload |
|---|---|---|
| handshake | cliente → servidor | `auth: { token }`; conexão recusada se o token for inválido |
| `session` | servidor → cliente | `{ userId, instanceId }` |
| `message:send` | cliente → servidor (com ack) | `{ conversationId, content, clientMsgId }` → ack `{ ok: true, message }` ou `{ ok: false, error }` |
| `message:new` | servidor → cliente | `message` |
| `conversation:new` | servidor → cliente | `conversation` |

---

## 8. Semântica de Entrega, Ordenação e Consistência

Decisões explícitas (material direto para o relatório):

- **Durabilidade antes da entrega:** a mensagem só é transmitida após a escrita confirmada pela **maioria do replica set** (2 de 3 nós). Consequência: um push perdido nunca significa mensagem perdida, e uma mensagem confirmada sobrevive à queda do primário. O histórico é a fonte da verdade; o tempo real é uma otimização de latência sobre ele.
- **Entrega em tempo real: melhor esforço (at-most-once no push), com recuperação garantida pelo histórico.** Se o destinatário está offline ou sua instância caiu no instante do broadcast, ele não recebe o push, mas recupera tudo na reconexão (§6.6). Não há fila de pendências por usuário: o banco cumpre esse papel sem custo adicional.
- **Envio idempotente (exactly-once na persistência):**
  - O cliente gera um `clientMsgId` por mensagem e reenvia com o mesmo ID se não receber ack.
  - O índice único `(senderId, clientMsgId)` impede duplicatas.
  - Num reenvio de mensagem já persistida, o servidor devolve a mensagem existente no ack e a **republica** na sala. Isso cobre o caso em que a instância caiu entre persistir e publicar; quem já a tinha descarta pelo `_id`.
- **Deduplicação no cliente:** toda mensagem é indexada por `_id`. A mensagem otimista exibida ao remetente é substituída pela persistida via `clientMsgId`.
- **Ordenação:** por `(createdAt, _id)` dentro de cada conversa, com o timestamp do servidor que persistiu a mensagem. Entre instâncias com relógios levemente divergentes (mesmo host no Compose, diferença desprezível), pode haver reordenação marginal de mensagens quase simultâneas de remetentes distintos. Aceito: é o comportamento de chats comerciais. A ordem de um mesmo remetente é preservada, porque ele só envia a próxima mensagem pela mesma conexão.
- **Consistência entre serviços:** a única referência cruzada é o `userId` imutável (do JWT) e o username desnormalizado. Não há transação distribuída, saga ou consistência eventual a gerenciar; a fronteira de dados foi desenhada para que isso não exista.
- **Consistência no replica set:** leituras no primário (`readPreference: primary`) e escritas com `w: majority`. Um cliente sempre lê o que acabou de escrever, e nenhuma escrita confirmada é revertida por failover.

---

## 9. Escalabilidade Horizontal

| Camada | Como escala | O que permite |
|---|---|---|
| `chat-service` | adicionar réplicas atrás do Nginx | stateless + JWT (AD-04) + backplane Redis (AD-07): nenhuma instância precisa conhecer as outras |
| `auth-service` | adicionar réplicas atrás do Nginx | stateless puro; o custo dominante (bcrypt) se divide entre as réplicas |
| Frontend | arquivos estáticos | sem servidor de aplicação |
| MongoDB | replica set (disponibilidade); sharding por `conversationId` como caminho de escala de escrita | fora do escopo (§14) |
| PostgreSQL / Redis | verticalmente no escopo do trabalho | réplicas/cluster como evolução (§14) |

**Demonstração (estudo de caso CE-2, §12.4):** cada réplica do chat recebe um limite de CPU (ex.: `cpus: "0.5"`), para que uma réplica sature com a carga do teste. Em seguida, o mesmo cenário roda com 1, 2 e 3 réplicas, comparando vazão e latência de entrega (p50/p95/p99). Sem esse limite, 100 usuários numa máquina moderna não saturariam nem uma réplica, e a comparação não mostraria diferença.

---

## 10. Alta Disponibilidade

- **Redundância ativa-ativa** nos dois serviços de negócio: 2 réplicas do auth e 3 do chat atendendo simultaneamente. A queda de uma réplica não interrompe o serviço.
- **Replicação dos dados de mensagens:** MongoDB em replica set com failover automático (AD-11).
- **Failover do cliente:** o Socket.IO reconecta automaticamente, e o balanceador direciona a reconexão a uma réplica viva. Ela revalida o JWT e recoloca o usuário nas salas. Mensagens do intervalo são recuperadas do histórico (§6.6).
- **Failover do REST:** `proxy_next_upstream` no Nginx tenta outra réplica quando uma falha.
- **Failover da chamada interna chat→auth:** lista de réplicas com tentativa na próxima (§4.2).
- **Isolamento de falhas entre serviços:** com o auth fora do ar, usuários autenticados continuam conversando (JWT local). Com o chat fora do ar, o login continua funcionando.
- **Healthchecks + reinício automático:** o Compose reinicia containers que falham, e o Nginx retira da rotação réplicas que não respondem.

### 10.1 Matriz de falhas (o que acontece quando cada componente cai)

| Componente que falha | Efeito para o usuário | Recuperação | Perda de dados |
|---|---|---|---|
| 1 réplica do `chat-service` | conexões daquela réplica caem e reconectam em ~1–3 s em outra réplica | automática (Socket.IO + Nginx) | nenhuma (lacunas recuperadas pelo histórico) |
| 1 réplica do `auth-service` | nenhum (Nginx e chat usam a outra) | automática | nenhuma |
| Todas as réplicas do auth / PostgreSQL | cadastro, login, diretório e criação de conversas indisponíveis; **conversas existentes continuam funcionando** | reinício do container | nenhuma |
| 1 nó secundário do MongoDB | nenhum (maioria de 2/3 mantida) | reinício do container; o nó ressincroniza sozinho | nenhuma |
| Nó primário do MongoDB | envios falham por ~10–12 s (eleição); o cliente reenvia de forma idempotente | automática (eleição + driver) | nenhuma mensagem confirmada |
| 2 nós do MongoDB | sem maioria: envio e histórico indisponíveis | reinício dos containers | nenhuma mensagem confirmada |
| Redis | push **entre instâncias** para; as mensagens continuam sendo persistidas e aparecem na reconexão ou ao reabrir a conversa | reinício do container; o adaptador reconecta | nenhuma |
| Nginx | sistema inacessível para novas requisições e conexões | reinício do container | nenhuma |

**Cenários de demonstração ao vivo:** (1) derrubar uma réplica do chat durante uma conversa ativa; (2) derrubar o primário do MongoDB e mostrar a eleição e a continuidade. Nos dois casos, a interface se recupera sem perda de mensagens.

**Limites honestos:** Nginx, PostgreSQL e Redis são instâncias únicas. A justificativa é que cada uma tem impacto limitado e bem caracterizado (tabela acima) e custo de replicação desproporcional. Os caminhos de evolução estão na §14.

---

## 11. Segurança (escopo acadêmico)

- Senhas: bcrypt com salt (nunca texto puro ou hash rápido); requisitos mínimos de senha (≥ 8 caracteres).
- JWT assinado e com expiração; segredo fora do código (variável de ambiente).
- Identidade do remetente sempre derivada do token; membership da conversa validada a cada envio e a cada leitura de histórico.
- Validação de entrada nas fronteiras REST e WebSocket (tamanho de mensagem, formatos, IDs).
- Endpoint interno do auth fora do prefixo roteado pelo gateway e protegido por `X-Internal-Token`.
- Bancos, Redis e serviços inacessíveis de fora da rede interna do Compose; a única porta exposta é a do gateway.
- Conteúdo das mensagens renderizado como texto no React (sem `dangerouslySetInnerHTML`), o que evita XSS.
- **Fora do escopo (documentado):** HTTPS/WSS (a apresentação roda em rede local; a terminação TLS entraria no Nginx sem mudar nada nos serviços); rate limiting; revogação de tokens; autenticação interna do MongoDB/Redis; criptografia ponta a ponta.

---

## 12. Estratégia de Testes

### 12.1 Resumo

| Nível | Ferramentas | Cobre (mapeando o enunciado) |
|---|---|---|
| **Unitário** | Vitest (+ Supertest para camadas HTTP isoladas) | lógica de negócio de cada serviço, com dependências externas simuladas |
| **Integração** | Vitest + Supertest + `socket.io-client` contra o ambiente Compose | auth ↔ chat, autenticar e enviar mensagem, caminho multi-instância |
| **E2E (front ↔ backend)** | Playwright (dois navegadores) contra o ambiente Compose | comunicação do frontend real com os serviços de backend |
| **Carga / concorrência** | gerador próprio `loadtest/` (AD-12) | ≥ 100 usuários simultâneos e 20 grupos; balanceamento, escalabilidade e resiliência |

### 12.2 Testes unitários

- **auth:** regras de cadastro (formato de username, unicidade, senha mínima); hash e verificação de senha; **validação de credenciais de login** (correta, senha errada, usuário inexistente); emissão e validação de JWT (assinatura, expiração, token adulterado); troca de senha; endpoint interno recusando requisição sem `X-Internal-Token`.
- **chat:**
  - validação de membership;
  - regras de criação de conversas (canonicidade 1:1 via `pairKey`, grupo exige nome e ≥ 3 membros);
  - **persistência correta de mensagens** (campos vindos do JWT, e não do payload; timestamp do servidor; conteúdo validado);
  - idempotência por `clientMsgId`;
  - ordem "persistir antes de publicar" (o broadcast não ocorre se a escrita falhar);
  - failover do cliente interno do auth.

  O MongoDB é testado com `mongodb-memory-server` ou mocks; o Redis e o auth, com mocks.

### 12.3 Testes de integração e E2E

**Integração (contra o Compose completo):**
1. Cadastrar dois usuários e fazer login no auth (via gateway).
2. Conectar o WebSocket de cada um com o próprio token, **forçando instâncias diferentes**: o teste reconecta até o `instanceId` do evento `session` diferir.
3. Criar uma conversa, o que dispara a chamada interna chat → auth.
4. Enviar uma mensagem pelo usuário A e verificar que **B, conectado a outra instância, a recebe**.
5. Confirmar a mensagem no histórico via REST.

Casos negativos: conexão com token inválido é recusada; não membro não envia nem lê; com `auth-1` parado, a criação de conversa ainda funciona (failover).

**E2E com Playwright (front ↔ backend):** dois contextos de navegador fazem cadastro e login pela UI. Um cria a conversa, envia a mensagem, e o outro a vê aparecer sem recarregar a página. O mesmo fluxo é repetido para um grupo de 3 usuários. Executado também em viewport de celular, para evidenciar a responsividade.

### 12.4 Teste de carga e estudos de caso

**Cenário-base (atende o mínimo do enunciado):**
- **100 usuários** (`lt-001`…`lt-100`) cadastrados pelo `seed`.
- **20 grupos de 10 membros**, montados para que cada usuário esteja em exatamente 2 grupos:
  - grupos 1–10: blocos consecutivos de 10 usuários;
  - grupos 11–20: usuário *i* no grupo 11 + (*i* mod 10).

  Os grupos se cruzam, e os membros de um grupo ficam espalhados por instâncias diferentes.
- **50 conversas privadas** (pares aleatórios).
- **Fases:**
  1. login concorrente dos 100 usuários;
  2. abertura das 100 conexões WebSocket;
  3. regime de 3 minutos em que cada usuário envia uma mensagem a cada 2–4 s, sendo 80% em grupos e 20% em privadas;
  4. verificação final.
- **O gerador roda preferencialmente em outro notebook do trio**, apontando para o IP do host do sistema. Assim ele não disputa CPU com o sistema medido.

**Métricas coletadas:**
- latência de login (p50/p95);
- taxa de sucesso de conexão;
- **latência de entrega** envio → recebimento em cada destinatário (p50/p95/p99);
- latência de ack;
- vazão (mensagens persistidas/s e entregas/s);
- taxa de erro;
- **taxa de entrega** (entregas recebidas ÷ esperadas = mensagens × membros − 1) e conferência da contagem no MongoDB;
- **distribuição de conexões e requisições por instância** (evento `session` + `$upstream_addr` do Nginx).

**Estudos de caso (base da seção de avaliação do relatório):**

| ID | Pergunta | Experimento | Evidência esperada |
|---|---|---|---|
| CE-1 Balanceamento | A carga é distribuída de forma eficaz? | cenário-base com 3 réplicas do chat e 2 do auth | conexões ≈ 33/33/34 por instância de chat; logins divididos entre auth-1 e auth-2; taxa de entrega de 100% mesmo com membros em instâncias diferentes |
| CE-2 Escalabilidade horizontal | Adicionar servidores aumenta a capacidade? | CPU limitada por réplica (`cpus: "0.5"`); mesmo cenário com 1, 2 e 3 réplicas do chat, com taxa de envio crescente até saturar | curva de latência p95 × carga: o "joelho" se desloca para a direita a cada réplica adicionada; vazão máxima cresce com o número de réplicas |
| CE-3 Resiliência | O serviço continua com falha de componentes? | durante o regime: (a) `docker stop chat-2`; (b) `docker stop` no primário do MongoDB; (c) `docker stop auth-1` durante o login em massa | (a) as conexões migram em segundos, sem perda; (b) pico de latência/erros durante a eleição, seguido de recuperação, sem duplicatas nem perdas; (c) logins concluídos pela outra réplica |

Os gráficos e tabelas desses três estudos compõem a seção de avaliação do relatório.

### 12.5 Critérios de aceite

- Todos os testes unitários e de integração passando no CI (GitHub Actions: lint + unitários a cada push; integração sob demanda).
- Cenário-base com 100 usuários e 20 grupos: **taxa de entrega de 100%**, taxa de erro < 1% fora das janelas de falha induzida e latência de entrega p95 < 200 ms em regime (meta indicativa, a calibrar após a primeira medição).

---

## 13. Infraestrutura e Ambientes

- **Execução:** Docker Compose; um comando sobe o sistema completo. Rede interna isolada; volumes nomeados para persistência dos bancos entre reinícios.
- **Containers (12):**
  - `nginx` (gateway + frontend);
  - `auth-1`, `auth-2`;
  - `chat-1`, `chat-2`, `chat-3`;
  - `postgres`;
  - `mongo-1`, `mongo-2`, `mongo-3`;
  - `mongo-init` (one-shot: `rs.initiate` e encerra);
  - `redis`.
- **Recursos:** `--wiredTigerCacheSizeGB 0.25` em cada nó Mongo; limites de CPU nas réplicas do chat ativados por arquivo de override (`compose.loadtest.yml`) para o CE-2.
- **Configuração (12-factor):** tudo por variáveis de ambiente. Arquivo `.env` local não versionado, com um `.env.example` versionado. Principais variáveis: `JWT_SECRET`, `INTERNAL_TOKEN`, `DATABASE_URL`, `MONGO_URL`, `REDIS_URL`, `AUTH_INTERNAL_URLS`, `INSTANCE_ID`.
- **Ordem de subida:**
  1. bancos e Redis com healthcheck;
  2. `mongo-init` concluído (replica set com primário eleito);
  3. serviços (aguardam as dependências saudáveis);
  4. gateway.
- **Ambientes:**
  - **dev:** serviços com live-reload fora do Compose; dependências no Compose (Mongo como replica set de 1 nó, para manter a mesma string de conexão);
  - **demo/completo:** tudo containerizado. É o ambiente da apresentação, da integração, do E2E e da carga.
- **Repositório:** monorepo (`auth-service/`, `chat-service/`, `frontend/`, `gateway/`, `loadtest/`, `e2e/`, `docs/`), com `README` contendo o comando único de subida e de execução de cada suíte de testes.
- **CI:** GitHub Actions rodando lint + testes unitários a cada push.

---

## 14. Limitações Conhecidas e Evolução

Registradas deliberadamente: reconhecê-las no relatório vale mais do que escondê-las.

| Limitação | Por que foi aceita | Evolução natural |
|---|---|---|
| Nginx, PostgreSQL e Redis em instância única | Impacto de cada falha é limitado e caracterizado (§10.1); o banco do caminho quente (MongoDB) é replicado; replicar os demais tem custo desproporcional ao ganho no escopo | keepalived/VIP para o Nginx; streaming replication + Patroni no Postgres; Redis Sentinel ou `@socket.io/redis-streams-adapter` |
| Distribuição em um único host (Compose) | O enunciado não exige múltiplos hosts; a arquitetura é agnóstica a isso | Docker Swarm usando os notebooks do trio (mesmos containers, sem mudança de código) ou Kubernetes |
| Sem revogação de JWT / refresh tokens; troca de senha não invalida tokens emitidos | Complexidade sem valor demonstrável no escopo | lista de revogação no Redis ou tokens curtos + refresh |
| Push de melhor esforço (sem fila por usuário offline) | O histórico persistido e a recuperação na reconexão cobrem a lacuna sem custo extra | filas de pendências por usuário ou entrega com confirmação por destinatário |
| Grupos imutáveis após a criação (sem adicionar/remover membros) | Corte de escopo; o requisito de criação de grupos e 1:N é atendido na criação | operações de administração de grupo (com `socketsJoin`/`socketsLeave` entre instâncias) |
| Sem troca de username e sem exclusão de conta | Username imutável sustenta a desnormalização; exclusão quebraria o histórico | exclusão lógica (anonimização) |
| Sem recibos de leitura, digitação, presença online | Não exigidos; presença multi-instância exigiria coordenação extra via Redis | chaves de presença com TTL no Redis |
| Sem HTTPS no ambiente de demo | Rede local; terminação TLS é configuração de Nginx, não arquitetura | certificado no gateway |
| Sem sharding do MongoDB | 100–400 usuários não exigem; o replica set atende disponibilidade, não escala de escrita | sharding por `conversationId` |

---

## 15. Rastreabilidade Requisito → Solução

| Requisito | Onde é atendido |
|---|---|
| RF-01 Ciclo de vida do usuário / login | `auth-service` + JWT (AD-04, §4.1, §6.1, §7.1) |
| RF-02 Mensagens 1:1 | conversa `private` canônica + sala `conv:` (§5.2, §6.3) |
| RF-03 Mensagens 1:N e criação de grupos | conversa `group` + mesma malha de salas + `socketsJoin` entre instâncias (§5.2, §6.4) |
| RF-04 Persistência (nome do grupo, participantes, data/hora, mensagem) | coleções `conversations` (`name`, `members`, `createdAt`) e `messages` (`content`, `createdAt`), escrita antes do broadcast (AD-05, §5.2, §8) |
| RF-05 Tempo real com baixa latência | Socket.IO/WebSocket + backplane Redis (AD-06, AD-07), latência medida no CE-1/CE-2 (§12.4) |
| RF-06 Interface responsiva | SPA React: lista de conversas, visualização e envio; E2E em viewport desktop e celular (AD-10, §12.3) |
| RNF-01 Arquitetura distribuída | 2 serviços × N réplicas + gateway + replica set + Pub/Sub, coordenados por token e eventos (§1) |
| RNF-02 ≥ 2 microsserviços | `auth-service` e `chat-service` independentes, com bancos próprios (AD-02, AD-05) |
| RNF-03 Comunicação push persistente | WebSocket via Socket.IO (AD-06) |
| RNF-04 Banco(s) de dados | PostgreSQL (usuários) + MongoDB (mensagens), seguindo a recomendação do enunciado (AD-05) |
| RNF-05 Alta disponibilidade | réplicas ativa-ativa, replica set do Mongo, failover de cliente e interno, matriz de falhas (§10, AD-11), demonstrada no CE-3 |
| RNF-06 Escalabilidade horizontal | stateless + JWT + Redis backplane (§9), demonstrada no CE-2 |
| RNF-07 Replicação e balanceamento | réplicas da aplicação + replica set do Mongo (AD-11) + Nginx LB (AD-08), demonstrados no CE-1 |
| RNF-08 Plano de testes | unitário, integração, E2E e carga com 100 usuários e 20 grupos (§12) |
| RNF-09 Relatório (≤ 10 páginas) e apresentação | este documento é a fonte a ser destilada no relatório; os estudos de caso fornecem a avaliação |

---

## 16. Divisão do Trabalho no Trio

Proposta de três frentes com fronteira pelo contrato da §7.1, para trabalharem em paralelo desde o início:

| Frente | Responsabilidades principais | Testes sob responsabilidade |
|---|---|---|
| **A — Auth + infraestrutura** | `auth-service`, PostgreSQL, Docker Compose, Nginx, replica set do MongoDB, CI | unitários do auth; integração auth ↔ chat |
| **B — Chat** | `chat-service` (REST, Socket.IO, adaptador Redis, idempotência, recuperação) | unitários do chat; integração multi-instância |
| **C — Frontend + avaliação** | SPA React, gerador de carga (`loadtest/`), E2E com Playwright, execução dos estudos de caso e gráficos | E2E; carga; CE-1 a CE-3 |

O relatório é escrito a seis mãos: cada frente redige a parte da sua área, e a frente C consolida a avaliação.

**Marcos sugeridos:**
1. Contrato fechado e Compose subindo os bancos.
2. Fluxo mínimo de ponta a ponta (login → enviar → receber) em uma instância.
3. Multi-instância (Redis) + replica set.
4. Suítes de teste completas.
5. Estudos de caso medidos.
6. Relatório e ensaio da apresentação (incluindo as falhas ao vivo).
