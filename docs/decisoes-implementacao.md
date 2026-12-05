# Decisões de Implementação

Este documento registra decisões tomadas **durante a implementação** que
**divergiram** do `architecture.md` (contradizem ou corrigem algo que o
documento dizia) ou o **detalharam** (preenchem uma lacuna que o
documento deixava em aberto — valores concretos, técnicas de código,
escolhas de biblioteca). `architecture.md` continua sendo a fonte da
verdade para a arquitetura; este arquivo é o complemento que explica
*como* ela foi construída e *por quê*, nos pontos em que o código
precisou decidir algo que o documento não fixava.

Cada entrada: **decisão** → **diverge ou detalha** (qual seção) →
**motivo**. Serve de insumo direto para a seção "decisões de projeto e
implementação" do relatório final (§1 do enunciado).

---

## 1. Infraestrutura e dados (compose, Postgres, Mongo)

### 1.1 — Advisory lock no schema do Postgres
- **Decisão:** `ensureSchema()` do `auth-service` usa
  `pg_advisory_lock`/`pg_advisory_unlock` em volta do `CREATE TABLE IF
  NOT EXISTS users`.
- **Detalha:** §13 (subida do sistema) e AD-02 (2 réplicas do auth).
- **Motivo:** achado rodando de verdade, não antecipado no papel —
  `auth-1` e `auth-2` sobem simultaneamente e ambos tentam criar o
  schema ao mesmo tempo; `CREATE TABLE IF NOT EXISTS` não é atômico sob
  concorrência no Postgres, e a segunda réplica crashava na primeira
  subida (erro `23505`, conflito em `pg_type`). O advisory lock
  serializa a criação entre réplicas sem precisar de uma ferramenta de
  migração dedicada, desproporcional ao escopo.

### 1.2 — `mongo-init` depende de `service_started`, não `service_healthy`
- **Decisão:** no `docker-compose.yml`, `mongo-init` espera os três nós
  Mongo com `condition: service_started`.
- **Detalha:** AD-11 (replica set).
- **Motivo:** o healthcheck dos nós Mongo só passa com o replica set já
  tendo primário eleito — e é justamente o `mongo-init` quem dispara
  essa eleição (`rs.initiate()`). Se ele esperasse `service_healthy`,
  seria um deadlock: ninguém nunca fica saudável sem o init rodar, e o
  init nunca roda esperando saúde.

### 1.3 — IDs de usuário gerados pela aplicação, não pelo Postgres
- **Decisão:** `id` da tabela `users` é um `crypto.randomUUID()` gerado
  em `userRepository.js`, inserido explicitamente — não
  `gen_random_uuid()` do Postgres.
- **Detalha:** §5.1 (modelo de dados do Postgres).
- **Motivo:** evita depender da extensão `pgcrypto` (ou `uuid-ossp`) só
  para gerar um UUID; o runtime já tem essa capacidade nativa.

### 1.4 — Healthcheck do gateway falhava por IPv6
- **Decisão:** o `healthcheck` do `gateway` usa `http://127.0.0.1/`,
  não `http://localhost/`.
- **Detalha:** AD-08 (gateway).
- **Motivo:** bug real, encontrado rodando o Compose completo pela
  primeira vez. `localhost` dentro do container resolve para `::1`
  primeiro, mas o Nginx só escuta em `0.0.0.0:80` (IPv4) — o tráfego
  real pela porta publicada nunca foi afetado, só o healthcheck
  interno, que ficava `unhealthy` com `wget: can't connect`.

### 1.5 — Portas diretas dos serviços de aplicação, depois removidas
- **Decisão:** enquanto o gateway não existia, `auth-1`/`auth-2` e
  `chat-1..3` publicavam porta própria no host (`3001`..`3005`), para
  permitir curl direto na verificação manual. Assim que o gateway
  entrou (AD-08), essas portas foram trocadas por `expose` (só rede
  interna).
- **Diverge, temporariamente:** §11 ("a única porta exposta é a do
  gateway") — só durante as fases em que o gateway ainda não existia.
- **Motivo:** sem gateway, não havia como testar os serviços de outra
  forma; documentado desde o início como provisório (comentário no
  `docker-compose.yml` dizia isso explicitamente), e corrigido assim
  que o gateway ficou pronto — não é uma divergência que persiste.

---

## 2. `auth-service`

### 2.1 — Comparação do `X-Internal-Token` em tempo constante
- **Decisão:** `internalAuth` usa `crypto.timingSafeEqual`, não `===`.
- **Detalha:** §4.1, §11 (segurança).
- **Motivo:** o documento pede o header como "defesa em profundidade",
  mas não especifica a forma de comparação; `===` com strings vaza um
  canal lateral de tempo sobre um segredo comparado byte a byte —
  mitigação de custo zero.

### 2.2 — Limite superior de senha em 72 caracteres
- **Decisão:** `isValidPassword` rejeita senhas com mais de 72
  caracteres, além do mínimo de 8 do §11.
- **Detalha:** §11 (só definia o mínimo).
- **Motivo:** é o próprio limite do bcrypt (ele ignora silenciosamente
  o que exceder 72 bytes de entrada); rejeitar antes evita uma falsa
  sensação de segurança com senha "truncada" sem avisar o usuário.

### 2.3 — Mensagem de erro de login não distingue usuário inexistente de senha errada
- **Decisão:** `AuthError('credenciais inválidas')` genérico nos dois casos.
- **Detalha:** §7.1 (só definia o status `401`, não o texto).
- **Motivo:** evita enumeração de usuários via tentativa de login.

---

## 3. `chat-service` — REST (conversas e histórico)

### 3.1 — "Última atividade" da listagem de conversas usa `createdAt`
- **Decisão:** `GET /api/chat/conversations` ordena por `createdAt`
  da conversa, não por última mensagem.
- **Diverge, temporariamente:** §7.1 diz "ordenadas pela última
  atividade".
- **Motivo:** na fase REST (antes do envio de mensagens existir), não
  havia nenhum evento de "atividade" além da criação — não dava para
  implementar o campo certo sem inventar um dado que o envio ainda não
  gerava. Documentado em comentário no código desde essa fase; **ainda
  não corrigido** mesmo depois do envio via WebSocket existir — é uma
  divergência real pendente, não só histórica. Ação pendente: trocar
  por um `lastMessageAt` atualizado a cada `message:send`.

### 3.2 — ObjectId malformado tratado como 404, não 400
- **Decisão:** um `conversationId` com formato inválido (não é um
  ObjectId de 24 hex) retorna `404 conversa não encontrada`, igual a um
  ID bem formado mas inexistente.
- **Detalha:** §7.1 (não especifica esse caso).
- **Motivo:** não vazar ao cliente se o problema foi o formato ou a
  existência é uma prática defensável e mais simples que validar o
  formato numa camada à parte — mesmo sinal (404) para "não existe" e
  "nem poderia existir assim".

### 3.3 — `before` e `after` são mutuamente exclusivos
- **Decisão:** informar os dois na mesma requisição de histórico é
  erro de validação (`400`).
- **Detalha:** §7.1 ("`?before=` ou `?after=`" — a leitura adotada é
  "ou exclusivo").
- **Motivo:** os dois juntos são semanticamente ambíguos (paginar para
  trás e para frente ao mesmo tempo); a palavra "ou" do contrato já
  sugeria exclusividade, só tornada explícita em código.

### 3.4 — Limite padrão do histórico: 50 mensagens
- **Decisão:** `GET .../messages` sem `limit` retorna 50 mensagens, não o teto de 100.
- **Detalha:** §7.1 (só fixava o teto, "≤ 100").
- **Motivo:** §6.5 já falava em "últimas 50 mensagens" como o
  comportamento de abrir uma conversa — o default reaproveita esse
  número.

---

## 4. `chat-service` — tempo real (WebSocket, Redis)

### 4.1 — Dependência circular resolvida com *late binding*
- **Decisão:** `conversationService` recebe um `realtimeNotifier`
  construído **sem** `io` (método `setIO` chamado depois); o health
  check recebe um `redisStatusFn` com o mesmo truque, via um objeto
  mutável (`redisStatusHolder`).
- **Detalha:** §4.2, §6.4 (não entra em detalhe de como o código resolve isso).
- **Motivo:** ordem de construção: `conversationService` precisa existir
  antes do `app` (Express), que precisa existir antes do `httpServer`,
  que precisa existir antes do `io` (Socket.IO) — mas o notificador de
  `conversation:new` e o status do Redis só existem depois do `io`. O
  objeto é criado "vazio" e "ligado" depois, sempre antes de
  `httpServer.listen()`, nunca antes de qualquer requisição real.

### 4.2 — Idempotência de mensagem via erro de chave duplicada do Mongo
- **Decisão:** `messageRepository.create` tenta inserir; se o índice
  único `(senderId, clientMsgId)` rejeitar (`err.code === 11000`),
  busca e devolve a mensagem já existente em vez de propagar o erro.
- **Detalha:** §8 ("um reenvio da mesma mensagem não gera duplicata").
- **Motivo:** é a forma concorrência-segura de implementar a regra —
  checar-antes-de-inserir teria uma corrida (duas tentativas quase
  simultâneas passariam a checagem antes de qualquer uma inserir);
  confiar no índice e tratar o erro é atômico de verdade.

### 4.3 — Parâmetros concretos do reenvio sem ack
- **Decisão:** timeout de 4s por tentativa, no máximo 5 tentativas,
  depois disso a mensagem fica marcada como falha (com reenvio manual
  disponível).
- **Detalha:** §8 (diz que o cliente reenvia, não quando nem quantas vezes).
- **Motivo:** valores escolhidos para a demonstração/escopo acadêmico;
  sem eles o reenvio seria infinito (recurso preso indefinidamente) ou
  sem um número claro para justificar no relatório.

### 4.4 — Campo `redis` do health check: `"not_configured"` numa fase, depois real
- **Decisão:** entre a fase REST e a fase de tempo real, `GET
  /api/chat/health` respondia `redis: "not_configured"` em vez de
  tentar checar algo que ainda não existia.
- **Detalha:** §7.1 (contrato já previa o campo; só o valor nessa janela era provisório).
- **Motivo:** o campo faz parte do contrato desde o início, mas o
  Redis/Socket.IO só foram implementados depois — reportar status real
  de algo que não existe seria pior que admitir o estado da
  implementação. Resolvido (campo real) assim que o adaptador Redis
  entrou.

---

## 5. Gateway (Nginx)

### 5.1 — Dois blocos `upstream` para o chat (REST e WebSocket)
- **Decisão:** `chat_rest_backend` (round-robin, padrão) e
  `chat_ws_backend` (`least_conn`), apontando para os mesmos 3
  backends.
- **Detalha:** §4.3 (a tabela já pede métodos diferentes por rota; não
  detalha que isso exige dois upstreams).
- **Motivo:** o método de balanceamento é propriedade do bloco
  `upstream`, não da `location` — não dá para ter round-robin e
  `least_conn` nos mesmos servidores dentro de um único bloco.

### 5.2 — `/internal/*` bloqueado com `return 404` explícito
- **Decisão:** um `location ^~ /internal/ { return 404; }` explícito,
  em vez de simplesmente não ter rota para o caminho.
- **Detalha:** §4.3 ("bloqueado (não roteado)").
- **Motivo:** torna o bloqueio demonstrável e testável por si (um
  `curl` com token válido ainda recebe 404, prova que nem chega a sair
  do Nginx) em vez de depender do comportamento incidental de "não
  bateu em nenhuma rota".

### 5.3 — Build multi-stage do gateway inclui o frontend
- **Decisão:** `gateway/Dockerfile` tem um estágio Node que builda
  `frontend/` e copia o `dist/` para o estágio Nginx; o contexto de
  build no `docker-compose.yml` é a raiz do repo (não `./gateway`).
- **Detalha:** AD-10 ("build estático servido pelo Nginx" — não detalha o mecanismo).
- **Motivo:** um único Dockerfile reproduz exatamente "o Nginx serve o
  build do frontend" sem exigir um passo manual de build fora do
  Compose nem publicar o `dist/` em outro lugar.

---

## 6. Frontend

### 6.1 — Composer de mensagem presente no layout, porém desabilitado (fase REST)
- **Decisão:** durante a fase "só REST" do frontend, o campo de envio
  existia visualmente mas não submetia nada.
- **Detalha:** instrução explícita do próprio pedido daquela fase ("por
  enquanto, só REST"), não uma divergência da arquitetura.
- **Motivo:** não havia (nem há) endpoint REST para enviar mensagem —
  isso é WebSocket por decisão arquitetural (AD-06). Simular um envio
  via REST inexistente seria inventar um contrato; deixar desabilitado
  com texto explicando foi a opção honesta. Resolvido quando o
  WebSocket entrou no frontend.

### 6.2 — Texto do botão de submit diferente do texto da aba
- **Decisão:** as abas dizem "Entrar"/"Criar conta"; o botão de
  submit diz "Acessar"/"Cadastrar".
- **Detalha:** nenhuma seção específica — decisão de UI/acessibilidade.
- **Motivo:** bug real encontrado numa verificação com navegador de
  verdade (Playwright): dois elementos com o mesmo texto na mesma tela
  confundem leitores de tela e qualquer seletor por texto.

### 6.3 — `ChatContext` como fonte única de conversas e mensagens
- **Decisão:** toda a lógica de REST (listar, histórico) e WebSocket
  (push, envio, reconexão) está num único módulo
  (`src/context/ChatContext.jsx`), não duas camadas separadas.
- **Detalha:** §6.2–§6.6 (descrevem o comportamento, não a estrutura do código).
- **Motivo:** manter os dois canais como fontes de dado separadas
  criaria divergência de estado (ex.: uma mensagem chegando por push
  enquanto outra parte da UI ainda confia só no REST). Um único dono
  evita isso por construção.

### 6.4 — Expectativa de entrega calculada só entre membros conectados
- **Decisão:** ver item 7.3 (mesma lógica usada no `loadtest`); no
  frontend não há essa métrica, mas o princípio de design é o mesmo em
  espírito (a UI não espera confirmação de quem nunca esteve online).

---

## 7. `e2e/` e `loadtest/`

### 7.1 — Projeto "mobile" do Playwright usa Android (Chromium), não iPhone (WebKit)
- **Decisão:** `playwright.config.js` usa `devices['Pixel 7']`
  (Chromium) para o viewport de celular, não `devices['iPhone 13']`.
- **Diverge:** nenhuma seção específica exige um device em particular,
  mas "viewport de celular" sugeriria iPhone/Safari por padrão em
  muitos projetos.
- **Motivo:** restrição do ambiente de implementação, não do produto —
  o engine WebKit precisa de bibliotecas de sistema (`libgstreamer`,
  `libmanette` etc.) que exigem `sudo`, indisponível neste ambiente de
  desenvolvimento. Um device Android cobre o mesmo requisito (viewport
  estreito, `isMobile`, `hasTouch`) usando o Chromium já instalado.

### 7.2 — Usernames do gerador de carga: `lt_001`, não `lt-001`
- **Decisão:** `loadtest/src/seed.js` gera usernames com underscore.
- **Diverge:** §12.4 usa `lt-001`...`lt-100` (com hífen) como exemplo.
- **Motivo:** o exemplo do §12.4 viola a própria regra de formato de
  username já implementada e testada (§5.1: só `[a-z0-9_]`, sem
  hífen). Entre ajustar o exemplo narrativo do enunciado ou afrouxar
  uma regra de validação de dados real, a regra de dados prevalece — o
  gerador de carga se adapta ao formato real.

### 7.3 — `groupSize` generaliza a regra de pertencimento, mas só "fecha" quando `groupSize = √N`
- **Decisão:** `buildGroupPlan(users, groupSize)` implementa a regra
  "blocos consecutivos" + "resto da divisão" para qualquer `N` e
  `groupSize`, descartando grupos com menos de 3 membros.
- **Detalha:** §12.4 (a regra é descrita só para o caso concreto
  N=100, groupSize=10).
- **Motivo:** generalizar permite reusar o mesmo código no ensaio
  curto. Descoberta ao tentar `groupSize=5` com `N=10`: os grupos
  "coluna" (por resto) ficam com `N/groupSize` membros, não
  `groupSize` — só coincidem quando `groupSize = √N` (é por isso que
  100 usuários com grupos de 10 "fecha bonito": 100/10 = 10 =
  groupSize). Documentado no próprio código e no `README.md` do
  `loadtest/`.

### 7.4 — "Esperados" na taxa de entrega conta só membros conectados
- **Decisão:** `expectedRecipients` de uma mensagem é o número de
  membros da conversa **com socket conectado no momento do envio**, não
  o total de membros cadastrados.
- **Detalha:** §12.4 (fórmula "mensagens × membros − 1", sem dizer se
  "membros" inclui quem nunca conectou).
- **Motivo:** contar membros que falharam no login/conexão (ou nunca
  farão parte deste `run`) infla artificialmente o denominador com algo
  que o sistema não tinha como entregar de verdade — a métrica ficaria
  injusta com o próprio sistema sob teste.

### 7.5 — Verificação da contagem no Mongo é feita via REST, nunca com acesso direto ao banco
- **Decisão:** `run.js` confirma a persistência consultando
  `GET /api/chat/conversations/:id/messages?after=<início do regime>`
  (paginado), não uma conexão direta ao MongoDB.
- **Detalha:** §4.4 ("via API pública, para exercitar o caminho
  real") e §12.4 ("conferência da contagem no MongoDB").
- **Motivo:** o gerador de carga não tem (nem deveria ter) credenciais
  de banco — ele existe para testar o sistema pelas portas que um
  cliente real usaria. A janela `after=` isola as mensagens desta
  execução de qualquer sobra de uma execução anterior contra o mesmo
  cenário.

### 7.6 — Gráficos PNG com `@napi-rs/canvas`, não `canvas`/`chartjs-node-canvas`
- **Decisão:** `loadtest/src/charts.js` desenha barras/histogramas
  manualmente sobre `@napi-rs/canvas`.
- **Detalha:** AD-12 ("um script separado gera os gráficos" — não
  especifica biblioteca).
- **Motivo:** o pacote `canvas` (usado por `chartjs-node-canvas`)
  depende de bibliotecas nativas (Cairo/Pango) que não compilam sem
  `sudo` neste ambiente; `@napi-rs/canvas` resolve o mesmo problema com
  binários pré-compilados, validado com um teste de fumaça antes de
  adotado.

### 7.7 — Cruzamento com o log do Nginx é melhor esforço, com *fallback* silencioso
- **Decisão:** `report.js` tenta ler `docker compose logs gateway` e
  mapear `$upstream_addr` para o nome do serviço; se o Docker não
  estiver acessível (ex.: gerador rodando de outra máquina), a seção
  do relatório correspondente é omitida, sem erro.
- **Detalha:** §12.4 ("distribuição de... requisições por instância
  (evento `session` + `$upstream_addr` do Nginx)" — não diz como obter
  o segundo quando o gerador roda remotamente).
- **Motivo:** AD-12 recomenda rodar o gerador de outra máquina — nesse
  caso não há acesso ao Docker local. A distribuição de conexões via
  evento `session` (sempre disponível, pois vem do próprio protocolo)
  é o dado principal; o log do Nginx é um reforço quando possível.
  Bug real corrigido no processo: `docker inspect --format` com o nome
  da rede `chat-net` (hífen) quebra o parser de template do Go — precisa
  da função `index` em vez de acesso direto ao campo.

### 7.8 — Distribuição de login por instância usa offset de linha no log, não janela de horário
- **Decisão:** `nginxLog.getUpstreamCounts` isola as linhas de uma fase
  por **posição** no log (`afterLine`, via `getGatewayLogLineCount`
  tirado antes da fase), não por `sinceIso`/`untilIso`.
- **Detalha:** §12.4 ("logins divididos entre auth-1 e auth-2" — não
  diz como atribuir um login a uma réplica, já que a resposta do login
  não carrega `instanceId`, diferente do `/health`).
- **Motivo:** bug real, encontrado rodando o CE-1 de verdade (não em
  teste isolado): `$time_local` do Nginx só tem resolução de **segundo**.
  Quando o `seed` e o `run` acontecem em sequência rápida (como é o
  caso), os logins de um e de outro caem no mesmo segundo ou em
  segundos adjacentes, e uma janela por horário — mesmo arredondada —
  ora rejeita logins de verdade (achado no ensaio curto: só 0 contado
  quando deveria ser >0), ora inclui logins de uma fase anterior que não
  deveriam contar (achado no CE-1 real: 77+55=132 logins contados para
  só 100 reais). Posição no log é imune a isso: o log é append-only e a
  chamada que tira a "foto" do tamanho atual é síncrona, então nada
  escrito antes dela pode ser contado como "depois".

### 7.9 — `fetchGatewayLogLines` descarta o elemento vazio final do `split('\n')`
- **Decisão:** a função que lê o log do `gateway` remove o último
  elemento se for uma string vazia, antes de contar linhas ou fatiar
  por offset.
- **Detalha:** item 7.8 (é o que faz o offset de linha funcionar certo).
- **Motivo:** outro bug real, achado no mesmo processo de depuração do
  item acima: `docker compose logs` sempre termina com `\n`, e
  `texto.split('\n')` sobre um texto terminado em `\n` produz um
  elemento vazio extra no fim do array. Sem descartar esse elemento, o
  offset ficava uma unidade alto — a primeira linha nova de cada
  leitura seguinte era pulada por engano (confirmado isolando o caso:
  5 logins reais, só 4 contados). Reproduzido e corrigido com um teste
  direto de 5 chamadas reais antes de confiar no número de novo.

### 7.10 — `loadtest/src/ce1.js` reusa o mesmo seed entre execuções e valida a topologia antes de rodar
- **Decisão:** o script do CE-1 semeia uma vez só (se
  `results/ce1/seed.json` não existir) e reusa esse mesmo cenário nas
  execuções seguintes; antes de rodar, verifica que as 3 réplicas do
  chat **não** têm limite de CPU ativo (`NanoCpus !== 0` aborta com
  mensagem explicando que isso é o `compose.loadtest.yml` do CE-2).
- **Detalha:** §12.4 ("cenário-base com 3 réplicas do chat e 2 do
  auth" — não diz se cada execução deveria semear de novo nem como
  garantir a topologia certa).
- **Motivo:** reexecutar o `seed` a cada vez criaria grupos duplicados
  a cada execução (sem unicidade de nome no Mongo, o cenário cresceria
  sem limite) e tornaria as 3 execuções incomparáveis entre si — o
  objetivo de "rodar 3 vezes" é checar se o resultado é consistente
  sobre o **mesmo** cenário, não gerar 3 cenários diferentes. A
  checagem de CPU evita o erro silencioso de rodar o CE-1 por engano
  com o override do CE-2 ainda aplicado de uma sessão anterior.

### 7.11 — Amostragem de CPU em processo separado do gerador
- **Decisão:** `loadtest/src/sampleContainerCpu.js` roda como processo
  **separado** (`spawn` com `detached: true`), nunca importado por
  `run.js`, para amostrar `docker stats` dos containers; a CPU do
  próprio gerador é amostrada de dentro de `run.js`, mas só com
  `process.cpuUsage()` (leitura de contador do SO, não bloqueante) —
  nunca com uma chamada que bloqueie o event loop.
- **Detalha:** §12.4 (não exige medir CPU do gerador/containers; isso
  nasceu de uma investigação pontual, não do contrato — ver o
  `RESUMO.md` do CE-1 para o motivo concreto).
- **Motivo:** `docker stats` com `execFileSync` bloqueia o processo
  chamador até retornar (centenas de ms); medir CPU não pode ser a
  própria causa de uma distorção no que está sendo medido (o gerador
  ficaria "ocupado" artificialmente pela própria instrumentação). Um
  processo à parte evita esse autoengano.

### 7.12 — Modo demonstração do E2E (`E2E_SLOWMO`, `E2E_VIDEO`)
- **Decisão:** duas variáveis opcionais, desligadas por padrão:
  `E2E_SLOWMO=<ms>` vira `launchOptions.slowMo` no
  `playwright.config.js` (o timeout do teste cresce junto), e
  `E2E_VIDEO=1` grava um `.webm` por usuário. A gravação fica no helper
  `newUserContext` (`e2e/tests/helpers.js`, `recordVideo`) e não na
  opção `video` do config.
- **Detalha:** §12.3 (o E2E não muda de comportamento: sem as variáveis,
  roda igual a antes).
- **Motivo:** gravar e mostrar o teste na apresentação. A opção `video`
  do Playwright só grava o contexto padrão do runner, e os specs criam
  um contexto por usuário à mão (`browser.newContext`). Com ela, a
  execução não gerou nenhum vídeo, o que foi verificado na prática. Por
  isso a gravação é pedida em cada contexto criado.

### 7.13 — Sessão restaurada no F5 pelo payload do JWT, sem esperar o auth
- **Decisão:** ao carregar a página com um token no `localStorage`, o
  frontend lê `sub`/`username`/`exp` do payload do JWT
  (`AuthContext.jsx`, `userFromToken`) e entra direto como autenticado;
  o `GET /api/auth/me` roda em segundo plano e só derruba a sessão em
  `401` (token inválido, adulterado ou expirado) ou `404` (usuário não
  existe). Falha de rede, timeout ou `5xx` não deslogam. Token já
  expirado ou malformado volta ao login sem nenhuma chamada.
- **Detalha:** AD-04/§6.1 (JWT em `localStorage`, sem revogação) e §10.1
  ("auth fora do ar: quem já está logado segue conversando").
- **Motivo:** antes, qualquer erro no `/me` apagava o token — um F5 com
  uma réplica do auth caindo, ou com o auth inteiro fora, deslogava o
  usuário mesmo com o chat funcionando. Com as duas réplicas paradas, o
  primeiro `/me` leva ~6,5 s para falhar (`proxy_connect_timeout 3s` nas
  duas), por isso a tela não espera por ele. Ler o payload sem verificar
  a assinatura não é furo de segurança: o servidor continua verificando
  o token em toda requisição REST e no handshake do Socket.IO, e o `/me`
  em segundo plano desloga um token adulterado assim que o auth responde.
  Verificado no navegador: F5 com `auth-1` e `auth-2` parados segue
  logado e envia mensagem; token com assinatura adulterada volta ao login.
  A conversa aberta é guardada em `sessionStorage` (por usuário e por
  aba) e reaberta após o F5.

### 7.14 — Membros do grupo e data/hora nas mensagens, só com dados que já vêm do backend
- **Decisão:** o cabeçalho de um grupo tem um dropdown
  (`GroupMembersMenu.jsx`) com os membros, marcando "você" e "criador";
  toda mensagem mostra data e hora (`dd/mm/aaaa hh:mm`, com data e hora
  completas no `title`).
- **Detalha:** §5.2/§7.1 — usa `members` e `createdBy` da conversa e
  `createdAt` da mensagem, que já vinham em toda resposta. Nenhuma rota,
  payload ou evento novo; o contrato não muda.
- **Motivo:** RF-04 pede "data/hora" das mensagens e "participantes" do
  grupo, e a UI só mostrava a hora e não mostrava os membros. A lista de
  membros só existe no DOM com o menu aberto: fechada, nenhum username
  aparece duas vezes na tela (o E2E de grupo busca o nome do remetente
  com `getByText` estrito).

## 8. `loadtest/src/ce3.js` (CE-3 — Resiliência)

### 8.1 — Reusa o seed do CE-1; conexões com `reconnection: true`
- **Decisão:** `ce3.js` aponta por padrão para `results/ce1/seed.json` (mesmo
  cenário-base) e abre os sockets com `reconnection: true` — diferente de
  `run.js` (CE-1), que usa `reconnection: false` de propósito.
- **Detalha:** §12.4 (as rodadas do CE-3 usam "o regime", implicitamente o
  mesmo cenário dos outros estudos).
- **Motivo:** CE-1 mede throughput/balanceamento com conexões "descartáveis"
  (perder uma e não reconectar é aceitável para aquele estudo); CE-3
  especificamente testa a reconexão automática do cliente real (§6.6) — sem
  `reconnection: true`, não haveria nada para medir.

### 8.2 — Reenvio com o mesmo `clientMsgId` implementado no próprio gerador
- **Decisão:** `sendWithRetry` em `ce3.js` reenvia até 5 vezes com o mesmo
  `clientMsgId` quando o ack falha ou não chega, esperando a conexão voltar
  entre tentativas — mesma semântica do `ChatContext` do frontend.
- **Detalha:** §8 (descreve o comportamento esperado do cliente, não exige
  que o gerador de carga o implemente).
- **Motivo:** sem isso, o CE-3 não testaria de verdade a garantia de "sem
  duplicatas apesar do reenvio" — estaria só observando o que acontece com um
  cliente que desiste na primeira falha, um cenário mais fraco que o real.

### 8.3 — Bug de sequenciamento: falha injetada depois do login já ter terminado
- **Decisão:** a injeção de falha em `auth-login-kill` inicia os 100 logins
  sem aguardar, espera um `delay` curto, e só então chama `dockerStop`
  (bloqueante) — a função só aguarda o restante dos logins DEPOIS do stop
  retornar.
- **Diverge (de uma versão anterior do próprio script, corrigida antes de
  qualquer RESUMO.md valer):** a primeira versão agendava o `docker stop`
  num `setTimeout(1500ms)` solto, sem aguardar.
- **Motivo:** bug real, só visível rodando de verdade — 100 logins
  concorrentes terminam em menos de 1 segundo neste ambiente (bem mais rápido
  que os 1500ms do delay), então o stop disparava **depois** de todo o login
  já ter terminado, sem nenhuma sobreposição real com "o login em massa"
  (§12.4). Pior: como o `setTimeout` não era aguardado, ele ainda disparava
  *depois* da função principal já ter fechado os arquivos CSV, e a escrita do
  evento correspondente se perdia numa corrida com o `close()` do stream.

### 8.4 — Leitor de CSV reescrito para processar o arquivo inteiro, não linha a linha
- **Decisão:** `csvReader.js` não divide mais o arquivo por `\n` antes de
  parsear — percorre o conteúdo inteiro caractere a caractere, respeitando
  aspas (inclusive quebras de linha **dentro** de um campo entre aspas).
- **Diverge (do próprio `csvReader.js` anterior, usado desde o CE-1):** a
  versão anterior fazia `content.split('\n')` primeiro, e só then parseava
  cada "linha" already quebrada.
- **Motivo:** bug real, encontrado no CE-3 (`auth-login-kill`): a mensagem de
  erro de um `JSON.parse` malsucedido (tentando interpretar uma página HTML
  de erro do Nginx como JSON) inclui um trecho literal do corpo da resposta
  — que tinha `\n` de verdade. Isso partiu uma linha de CSV em várias,
  deslocando todas as colunas daquele ponto em diante e corrompendo
  silenciosamente a leitura (um gráfico saiu com uma barra "NaNms" antes de o
  bug ser encontrado). O CE-1 nunca expôs esse bug porque nenhuma de suas
  mensagens de erro continha quebra de linha.

### 8.5 — Tempo de recuperação do Mongo medido do instante da decisão, não de quando a sondagem começa
- **Decisão:** `tempoRecuperacaoMs` de `mongo-primary-kill` é calculado do
  instante em que o script decide derrubar o primário até o novo primário
  confirmado — **incluindo** o tempo que o próprio `docker stop` levou para
  retornar.
- **Diverge (de uma versão anterior do script):** a primeira versão só
  cronometrava a partir de quando `waitForNewPrimary` começava a sondar
  `rs.status()`, ou seja, **depois** de `docker stop` já ter retornado —
  reportando 1210ms em vez dos 11590ms reais.
- **Motivo:** `docker stop` é bloqueante e só retorna quando o container
  realmente para — se isso demora (hipótese mais provável: o grace period
  padrão do Docker entre SIGTERM e SIGKILL), esse tempo é parte real da
  indisponibilidade do primário, não algo de fora da medição. A versão
  anterior subestimava a recuperação em quase 10×.

### 8.6 — Achado (não um bug do software, do próprio desenho): `least_conn` pode preferir um backend recém-morto
- **Observação:** cruzando o log do Nginx durante a recuperação do
  `chat-kill`, várias tentativas de reconexão foram roteadas de volta para
  `chat-2` minutos... segundos depois dele cair, com `connect() failed` +
  `upstream server temporarily disabled`, até o healthcheck passivo
  (`max_fails=3 fail_timeout=10s`) finalmente excluí-lo.
- **Detalha:** AD-08 (não previa esse efeito colateral específico de
  `least_conn` combinado com healthcheck passivo).
- **Motivo de registrar aqui (não é uma decisão de código, é uma limitação
  observada):** explica por que o tempo de reconexão medido (mediana 22,4s)
  é bem maior que a expectativa qualitativa do `architecture.md` ("conexões
  migram em segundos", §10.1) — `least_conn` vê o backend recém-caído com
  zero conexões (todas morreram com ele) e o considera "menos carregado",
  roteando novas tentativas para lá até o healthcheck passivo intervir. Vale
  como limitação documentada para o relatório (§14), não como bug a corrigir
  neste trabalho.

### 8.7 — Achado: `proxy_next_upstream` não cobre requisições já em andamento
- **Observação:** rodando `auth-login-kill` duas vezes, a segunda teve 4
  logins com falha real (erro ao interpretar uma página HTML de erro do
  Nginx como JSON) — todas requisições que já estavam em voo para `auth-1`
  no instante exato em que ele caiu.
- **Detalha:** §10.1 ("com auth fora do ar... logins concluídos pela outra
  réplica" — não distingue requisição nova de requisição em andamento).
- **Motivo de registrar:** `proxy_next_upstream` cobre bem o caso de uma
  conexão **nova** encontrando o backend já morto, mas não garante retry
  para uma conexão que já estava estabelecida e em andamento quando o
  backend caiu no meio — uma diferença real entre a leitura mais otimista do
  enunciado/arquitetura e o comportamento observado.

### 8.8 — Ressalva: medições de latência do `mongo-primary-kill` contaminadas pelo próprio gerador
- **Observação:** as mensagens com maior `ackLatencyMs` nessa rodada (até
  4,7s) tinham todas `attempts=1` — a escrita teve sucesso de primeira, mas o
  `ack` demorou para ser processado.
- **Detalha:** item 7.11 (mesma classe de problema, ainda não corrigida para
  este script).
- **Motivo:** `waitForNewPrimary` sonda `rs.status()` a cada 500ms via
  `execFileSync` **dentro do mesmo processo** que envia mensagens e processa
  acks — o event loop bloqueado nessas sondagens atrasa o processamento de
  acks que já tinham chegado, inflando a latência medida sem isso refletir
  atraso real do servidor. Diferente da CPU (item 7.11), não foi corrigido
  nesta rodada — registrado como limitação conhecida do script, não da
  arquitetura do sistema sob teste.

---

## 9. `loadtest/src/ce2.js` (CE-2 — Escalabilidade)

### 9.1 — Decisão: réplica controlada por `docker stop`/`docker start` de serviço nomeado
- **Decisão:** igual ao CE-3 — não há um único serviço `chat` escalável via
  `--scale`; cada réplica (`chat-1`/`chat-2`/`chat-3`) é um serviço nomeado
  separado no compose (§13). Variar "1, 2 ou 3 réplicas" para o CE-2 significa
  parar/religar containers específicos, não escalar um serviço.
- **Diverge/Detalha:** §13 (estrutura dos serviços), §12.4 (pede 1/2/3
  réplicas sem especificar o mecanismo).
- **Motivo:** consistência com a técnica já usada e validada no CE-3; evita
  introduzir uma segunda forma de controlar réplicas no mesmo projeto.

### 9.2 — Decisão: carga em degraus por **número de usuários ativos**, não por taxa de envio
- **Decisão:** o "degrau crescente" do CE-2 ramp-a o número de usuários do
  seed enviando mensagens simultaneamente (os primeiros K de 100, em ordem
  fixa), mantendo a cadência individual constante — não acelera a cadência
  de cada usuário já ativo.
- **Diverge/Detalha:** §12.4 (não especifica a forma do "crescente").
- **Motivo:** mapeia diretamente para a métrica do enunciado ("usuários
  simultâneos") e dá um ramp monotônico e reproduzível.

### 9.3 — Achado: cadência do cenário-base (2–4s) não satura 0.5 CPU com só 100 usuários
- **Observação:** rodando a calibração inicial com a cadência padrão do
  `loadtest` (2–4s por usuário, §12.4), a vazão máxima com 100 usuários
  ativos em 1 réplica a 0.5 CPU ficou em ~38 msgs/s — `docker stats chat-1`
  ao vivo durante o degrau mostrou CPU do container entre 25% e 43%, nunca
  perto do seu próprio limite de 50%. Sem o teto de CPU realmente binding,
  variar o número de réplicas não muda nada que a réplica sinta — e de fato
  as três curvas saíram embaralhadas, às vezes na ordem invertida (3
  réplicas pior que 1 em carga baixa).
- **Diverge/Detalha:** AD-09 (o limite de CPU do `compose.loadtest.yml`
  pressupõe que a carga do teste o satura; isso só é verdade acima de um
  certo volume de mensagens/segundo, que o seed de 100 usuários não alcança
  na cadência padrão).
- **Motivo:** o seed fixo de 100 usuários (reusado do CE-1 por consistência)
  limita quantos remetentes concorrentes existem; para alcançar o teto de
  CPU de uma réplica sem aumentar o seed, a cadência por usuário precisou
  ser acelerada (150–350ms) só no CE-2 — confirmado de novo com `docker
  stats` ao vivo (`chat-1` passou a bater ~50% nos degraus altos). Essa
  cadência é um parâmetro do script (`--min-interval-ms`/`--max-interval-ms`),
  não do cenário-base do `loadtest` (que continua em 2–4s, §12.4).

### 9.4 — Bug corrigido: detecção automática de "joelho" por limiar fixo de p95
- **Observação:** a primeira versão do script decidia o veredito (curvas
  separam / não separam) pelo primeiro degrau com p95 de entrega > 500ms em
  cada configuração. Em carga baixa (10–55 ativos), esse limiar é cruzado
  por ruído de infraestrutura compartilhada (GC, checkpoint do WiredTiger
  no Mongo, cold-start) sem relação com saturação real — um ponto isolado de
  839ms no primeiro degrau (10 ativos) da configuração de 3 réplicas disparou
  um "joelho" falso ali, fazendo o script concluir erroneamente que as curvas
  não se separavam na ordem esperada, mesmo com os dados de carga alta
  mostrando separação clara e consistente.
- **Detalha:** nenhuma seção específica — é um bug do script de medição, não
  do sistema sob teste.
- **Motivo:** corrigido comparando o p95 de entrega no **degrau mais pesado em
  comum** entre as configurações (último degrau, carga máxima testada) em vez
  do primeiro cruzamento de um limiar fixo — sinal mais robusto porque é
  exatamente onde a diferença real (se existir) é maior e mais estável. Ver
  interpretação completa em `loadtest/results/ce2/RESUMO.md`.

---

## Como manter este documento

Toda vez que uma tarefa de implementação exigir uma escolha que o
`architecture.md` não fixava, ou corrigir algo que ele dizia, registre
aqui antes de considerar a tarefa concluída — no mesmo formato acima
(decisão → diverge/detalha → motivo). Ver também `CLAUDE.md` (regra da
fonte da verdade) e, para os estudos de caso, o `RESUMO.md` de cada um
em `loadtest/results/<estudo>/`.
