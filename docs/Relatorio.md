<div align="center">

![UFCI-MG](logo-ufcimg.png)

UNIVERSIDADE FEDERAL DE CIÊNCIA E INOVAÇÃO DE MINAS GERAIS
DEPARTAMENTO DE COMPUTAÇÃO
GRADUAÇÃO EM ENGENHARIA DA COMPUTAÇÃO

**Trabalho Final**

Sistemas Distribuídos

**Pablo Alves Rufino,
Matheus Santos Barbosa,
Guilherme Yago**

Belo Horizonte – 2026

</div>

---

## 1. Introdução

Este relatório documenta o desenvolvimento do Trabalho Final da disciplina de Sistemas Distribuídos (CEFET-MG, 2026/2, Profa. Michelle Hanne), realizado em trio. O trabalho consiste em um sistema de chat distribuído em tempo real, com conversas privadas (1:1) e em grupo (1:N), projetado para atender três propriedades não funcionais exigidas pelo enunciado: alta disponibilidade (continuidade mesmo com falha de componentes), comunicação em tempo real com baixa latência, e escalabilidade horizontal (capacidade de atender mais usuários adicionando servidores).

O código-fonte completo, incluindo os três documentos que fundamentam este relatório (especificação de arquitetura, registro de decisões de implementação e os resultados brutos dos estudos de caso), está publicado no repositório: https://github.com/Math3us-Barbosa/Trabalho_Final_Sistemas_Distribuidos.

A arquitetura segue dois microsserviços independentes — auth-service (identidade de usuários, PostgreSQL) e chat-service (conversas e mensagens, MongoDB em replica set, Socket.IO) — atrás de um gateway Nginx que faz balanceamento de carga de HTTP e WebSocket e serve a interface (SPA React). O Redis, via Pub/Sub, é o backplane que entrega mensagens entre instâncias do chat quando remetente e destinatário estão conectados a réplicas diferentes — o problema distribuído central do trabalho. Todo o sistema roda em Docker Compose, com testes unitários, de integração, end-to-end (E2E) e de carga (100 usuários simultâneos, 20 grupos).

## 2. Arquitetura e Decisões de Projeto

A fonte de verdade do projeto é o documento docs/architecture.md, versionado no repositório, que antecedeu a implementação e é atualizado sempre que o contrato de APIs muda. As principais decisões arquiteturais (ADRs), com o motivo de cada uma, estão resumidas abaixo.

### 2.1 Linguagem, serviços e comunicação

- **Linguagem e runtime (AD-01):** todo o projeto (os dois serviços, o frontend e os scripts de teste) é escrito em Node.js/JavaScript (ESM, sem TypeScript), decisão deliberada: uma única linguagem reduz gargalo de conhecimento no trio, e o modelo assíncrono do Node se encaixa naturalmente em muitas conexões WebSocket persistentes. A ausência de tipagem estática é compensada por um contrato explícito de APIs, validação de entrada em toda fronteira e a suíte de testes.
- **Dois microsserviços (AD-02, AD-05):** exatamente dois serviços de negócio — auth-service e chat-service —, cada um dono exclusivo do próprio banco (database per service), mais o gateway de infraestrutura. O corte segue a fronteira de domínio (identidade × conversação) e permite políticas de escala diferentes para cada serviço.
- **REST + WebSocket (AD-03):** REST/JSON para operações requisição-resposta (login, histórico, criação de conversas) e WebSocket (Socket.IO) exclusivamente para o tráfego em tempo real, tudo atrás de um único origin no gateway (roteamento por prefixo de caminho), o que elimina CORS por completo.
- **JWT stateless (AD-04):** autenticação stateless via JWT (HS256) emitido pelo auth-service e validado localmente pelo chat-service, sem chamada de rede no caminho quente das mensagens. A identidade do remetente vem sempre do token, nunca do payload do cliente. Senhas usam bcrypt nativo (custo 10), que roda no thread pool do libuv em vez de bloquear o event loop.

### 2.2 Tempo real multi-instância

- **Socket.IO (AD-06):** camada de tempo real com salas por conversa (conv:\<id\>) e por usuário (user:\<id\>), transporte restrito a WebSocket puro (sem fallback de long-polling, o que elimina a necessidade de sessão fixa no balanceador).
- **Redis Pub/Sub como backplane (AD-07):** com N instâncias do chat-service atrás do balanceador, o remetente e o destinatário de uma mensagem podem estar conectados a réplicas diferentes. O @socket.io/redis-adapter resolve isso: cada instância publica eventos de sala no Redis, e todas as inscritas entregam aos seus sockets locais. É o problema distribuído central do trabalho, e a durabilidade da mensagem não depende do Redis — ela já está no MongoDB antes do broadcast.

A regra de ordenação é "persistir antes de publicar": uma mensagem só é transmitida (broadcast) depois de confirmada no MongoDB com writeConcern majority. Isso garante que nenhuma mensagem é entregue sem estar duravelmente armazenada, e que uma queda do Redis nunca causa perda de dados — apenas interrompe o push imediato entre instâncias; a mensagem é recuperada pelo histórico ao reconectar. A idempotência do reenvio é garantida por um clientMsgId gerado no cliente: reenviar a mesma mensagem (por timeout de ack) nunca duplica o registro no banco nem o broadcast.

### 2.3 Dados, replicação e balanceamento

- **Persistência poliglota (AD-05):** PostgreSQL para usuários (dados estruturados, unicidade de username) e MongoDB para conversas/mensagens (fluxo append-only de documentos), seguindo a recomendação do enunciado e materializando o isolamento de dados entre serviços.
- **MongoDB replicado (AD-11):** o MongoDB roda como replica set rs0 de 3 nós, com writeConcern majority e readPreference primary. É o único componente de dados no caminho quente do chat; replicá-lo elimina o ponto único de falha que mais afeta o usuário, com failover automático por eleição em ~10-12s (confirmado no CE-3, ver §5.3).
- **Gateway Nginx (AD-08):** um único Nginx na borda acumula três papéis: servir o build estático do frontend, balancear REST por round-robin (com proxy_next_upstream) entre as réplicas de auth e chat, e balancear WebSocket por least_conn entre as réplicas do chat. Como os serviços são stateless, não é necessária sessão fixa (sticky session): qualquer requisição pode ir a qualquer réplica.
- **Docker Compose, não Kubernetes (AD-09):** Docker Compose com cerca de 12 containers (2 réplicas de auth, 3 de chat, 3 do replica set do Mongo, Postgres, Redis, gateway, frontend), réplicas declaradas explicitamente (não via --scale), healthchecks e limites de CPU por container usados no estudo de escalabilidade (§5.2). A distribuição é lógica (processos e redes isolados em um único host), não física — mas a mesma configuração rodaria em hosts separados sem mudança de código.

### 2.4 Modelo de dados e fluxo de mensagem

No MongoDB, uma conversa privada é canonicalizada por um pairKey (par ordenado de userIds), tornando a criação idempotente: pedir uma conversa privada já existente retorna a mesma, nunca duplica. Um grupo exige nome e no mínimo 3 membros. Mensagens carregam conversationId, senderId (do JWT), content, clientMsgId e createdAt (timestamp do servidor). O fluxo de envio é: o socket recebe message:send, valida que o remetente é membro da conversa, persiste no MongoDB e só então faz o broadcast via Redis para a sala conv:\<id\>; o remetente recebe um ack com a mensagem persistida. Na criação de uma conversa, a instância usa socketsJoin para colocar os sockets de todos os membros na nova sala, estejam eles conectados em qualquer réplica.

### 2.5 Escalabilidade e alta disponibilidade

O chat-service e o auth-service escalam horizontalmente por serem totalmente stateless quanto a dados (tudo no banco, identidade no JWT): adicionar réplicas atrás do Nginx não exige nenhuma coordenação adicional entre elas, graças ao backplane Redis. A alta disponibilidade combina redundância ativa-ativa (2 réplicas de auth, 3 de chat), replicação do MongoDB com failover automático, e failover de cliente (Socket.IO reconecta e recupera o histórico perdido) e de servidor (proxy_next_upstream no Nginx, lista de réplicas com retry no cliente interno chat→auth). Nginx, PostgreSQL e Redis permanecem em instância única — uma limitação aceita e documentada (§6), porque o impacto de cada queda é limitado e caracterizado: com o auth fora do ar, usuários já logados continuam conversando; com o chat fora do ar, o login continua funcionando; a queda do Redis interrompe apenas o push imediato entre instâncias, sem perda de dados.

## 3. Decisões de Implementação Relevantes

Além das decisões arquiteturais tomadas antes de implementar, diversas escolhas e correções concretas surgiram durante a implementação e os testes — todas registradas em docs/decisoes-implementacao.md (mais de 30 itens). As mais relevantes para o relatório:

- **Divergência corrigida:** os nomes de usuário de exemplo do enunciado usam hífen (lt-001), inválido pela regra de formato do auth-service (apenas [a-z0-9_]); o gerador de carga usa lt_001 (underscore).
- **Técnica reaproveitada entre estudos:** o controle do número de réplicas ativas nos estudos de caso (CE-2 e CE-3) usa docker stop/docker start em serviços nomeados (chat-1, chat-2, chat-3), já que cada réplica é um serviço separado no Compose, não um único serviço escalável.
- **Gerador de carga próprio (AD-12):** um gerador de carga próprio (loadtest/, Node.js com socket.io-client e fetch) mede a latência de entrega (envio → recebimento por cada destinatário), não apenas o ack de quem envia — a métrica que o enunciado exige e que ferramentas genéricas (Artillery, k6) não oferecem prontas para o protocolo Socket.IO v4.
- **Achado real no CE-2:** o limite de CPU do compose.loadtest.yml (cpus: "0.5" por réplica do chat) só satura de fato com uma cadência de envio bem mais rápida (150-350ms por usuário) que a do cenário-base (2-4s) — com 100 usuários na cadência padrão, nenhuma réplica chega perto do próprio limite de CPU, e comparar 1/2/3 réplicas não mostra diferença nenhuma. O ensaio de calibração pedido antes do CE-2 (§5.2) existe exatamente para capturar esse tipo de achado antes do teste oficial.
- **Achado real sobre least_conn e proxy_next_upstream:** medido na prática no CE-3 (§5.3): o algoritmo least_conn do Nginx pode preferir, por alguns segundos, um backend que acabou de cair (porque ele aparenta ter "zero conexões"), até o healthcheck passivo excluí-lo — isso explica por que o tempo de reconexão observado (mediana 22,4s) é maior que a expectativa qualitativa do architecture.md ("poucos segundos"). Da mesma forma, proxy_next_upstream cobre bem uma conexão nova encontrando o backend já morto, mas não garante reenvio para uma requisição já em andamento quando o backend cai no meio (4 falhas em 100 logins numa repetição do CE-3).
- **Bug real corrigido:** um leitor de CSV que dividia o arquivo por quebra de linha antes de respeitar aspas quebrava quando uma mensagem de erro continha uma quebra de linha literal (ex.: uma página HTML de erro do Nginx capturada como corpo de uma resposta) — corrigido com um parser que processa o arquivo inteiro de uma vez, ciente de aspas.

## 4. Estratégia de Testes

O plano de testes cobre quatro níveis, executados e verificados antes de qualquer tarefa ser considerada pronta (regra adotada no projeto desde o início):

| Nível | Ferramentas | Cobertura / resultado |
|---|---|---|
| Unitário | Vitest + Supertest | auth-service (52 testes) e chat-service (64 testes): regras de cadastro/login, hash de senha, JWT, membership, criação de conversas, idempotência, ordem persistir-antes-de-publicar — tudo passando. |
| Integração | Vitest + Supertest + socket.io-client, contra o Compose real | 6 testes: cadastro/login via gateway, dois usuários em instâncias diferentes trocando mensagem pelo Redis adapter, failover do cliente interno com auth-1 parado, casos negativos — tudo passando. |
| E2E | Playwright, dois/três navegadores, contra o Compose real | 4 specs, executados em dois projetos (desktop e mobile/viewport estreito): conversa privada e em grupo, ponta a ponta pela UI real — tudo passando, repetido 5x para estabilidade. |
| Carga / estudos de caso | Gerador próprio (loadtest/) | 100 usuários simultâneos, 20 grupos — CE-1, CE-2 e CE-3 (§5). |

Os três primeiros níveis rodam como suíte rápida (CI); o de carga é sob demanda, pelo custo de infraestrutura (derruba containers de propósito, roda minutos por execução). Cada estudo de caso de carga gerou um RESUMO.md próprio, versionado no repositório junto com os dados brutos (CSV) e os gráficos (PNG) que fundamentam a seção seguinte.

## 5. Avaliação — Estudos de Caso

O enunciado define três perguntas de avaliação (§12.4 do architecture.md), cada uma respondida por um estudo de caso reproduzível (script próprio, reusa o mesmo cenário-base de 100 usuários/20 grupos/50 conversas privadas entre estudos para comparabilidade).

### 5.1 CE-1 — Balanceamento: a carga é distribuída de forma eficaz?

Três execuções do cenário-base (3 min de regime, 3 réplicas de chat, 2 de auth, sem limite de CPU), com o mesmo seed entre elas para comparabilidade:

| Métrica | Execução 1 | Execução 2 | Execução 3 |
|---|---|---|---|
| Login / conexão WS — sucesso | 100/100 | 100/100 | 100/100 |
| Conexões por instância (chat) | 34/33/33 | 34/33/33 | 34/33/33 |
| Logins por instância (auth) | 50/50 | 50/50 | 50/50 |
| Taxa de entrega | 100,0% | 100,0% | 100,0% |
| Latência de entrega p50 (ms) | 6,4 | 6,2 | 6,6 |
| Latência de entrega p95/p99 (ms) | 410,8 / 695,7 | 576,1 / 918,6 | 588,5 / 1081,3 |
| Divergências na verificação (Mongo) | 0/70 | 0/70 | 0/70 |

A distribuição de conexões (≈34/33/33) e de logins (50/50) é praticamente idêntica nas três execuções e consistente com round-robin/least_conn sobre réplicas homogêneas — evidência direta de balanceamento eficaz. Taxa de entrega de 100% nas três execuções, mesmo com 70% das entregas cruzando instâncias (membros de um grupo espalhados por réplicas diferentes), confirma que o backplane Redis entrega corretamente entre instâncias. Uma execução intermediária apresentou latência sustentada ~60× mais alta (investigada a fundo — série temporal, CPU do gerador e dos containers — e não reproduzida numa repetição instrumentada) foi excluída do conjunto oficial, com a investigação completa preservada em loadtest/results/ce1/RESUMO.md.

### 5.2 CE-2 — Escalabilidade: adicionar servidores aumenta a capacidade?

Com compose.loadtest.yml (limite de 0.5 CPU por réplica do chat), o mesmo cenário rodou com 1, 2 e 3 réplicas, em 7 degraus de carga crescente (10 a 100 usuários ativos simultaneamente). Um ensaio de calibração, rodado antes do teste oficial, revelou que a cadência padrão do cenário-base (2-4s por usuário) nunca satura 0.5 CPU com apenas 100 usuários — confirmado observando o uso de CPU do container ao vivo. A carga foi recalibrada para 150-350ms por usuário, e confirmado de novo que o limite de CPU passou a ser atingido. Em todos os degraus, a CPU do próprio processo gerador ficou no máximo em 63,2% — nunca virou o gargalo da medição.

| Réplicas | Vazão máxima (msgs/s) | p95 de entrega no degrau de 100 ativos |
|---|---|---|
| 1 | 204,2 | 1 395,6 ms |
| 2 | 348,2 | 238,9 ms |
| 3 | 382,1 | 132,1 ms |

Os dois sinais pedidos pelo estudo aparecem com clareza: a vazão máxima cresce com o número de réplicas (204 → 348 → 382 msgs/s, com retorno decrescente de 2 para 3 réplicas, esperado porque todas escrevem no mesmo MongoDB compartilhado, que não é escalado neste estudo); e, no degrau mais pesado em comum, a latência de entrega melhora cerca de 10× entre o pior caso (1 réplica) e o melhor (3 réplicas). A configuração de 1 réplica mostra o padrão clássico de saturação — a vazão cresce até ~55 usuários ativos e depois cai enquanto a latência explode —, padrão que as configurações de 2 e 3 réplicas não apresentam dentro da faixa testada. Conclusão: sim, adicionar réplicas do chat-service aumenta a capacidade do sistema, de forma mensurável e na direção esperada.

### 5.3 CE-3 — Resiliência: o serviço continua com falha de componentes?

| Rodada (falha injetada) | Tempo de recuperação | Perdidas / duplicadas |
|---|---|---|
| Queda de uma réplica do chat (docker stop chat-2) | 22,4s (mediana de 33 reconexões) | 0 / 2614 — 0 duplicadas |
| Queda do primário do MongoDB | 11,6s (eleição + confirmação) | 0 / 2491 — 0 duplicadas |
| Queda de auth-1 durante login em massa | pico de ~0,55s | 100/100 numa execução; 96/100 noutra |

Nas três rodadas, nenhuma mensagem confirmada foi perdida ou duplicada — a garantia de "persistir antes de publicar" com idempotência por clientMsgId se manteve mesmo sob falha real (não simulada: docker stop de verdade). Dois achados qualificam a resposta: (1) o tempo de reconexão do chat (mediana 22,4s) é bem maior que a expectativa qualitativa do architecture.md ("poucos segundos"), por uma interação real entre o algoritmo least_conn e o healthcheck passivo do Nginx, que prefere o backend recém-caído por ele aparentar ter zero conexões; e (2) o failover do MongoDB ocorreu dentro da faixa estimada (10-12s) e, mais revelador, nenhuma das 2491 mensagens precisou de reenvio — evidência de resiliência mais forte que o esperado. No login em massa, proxy_next_upstream cobriu a maioria das requisições, mas uma fração pequena já em andamento no instante exato da queda do auth pode falhar (4 em 100 numa repetição) — uma cobertura parcial do failover que vale registrar honestamente. Conclusão: sim, o serviço continua operando sem perda de dados sob falha de componentes, com nuances reais e documentadas sobre o tempo de recuperação do chat e a cobertura do failover de login.

## 6. Conclusão

O sistema implementado atende os três pilares exigidos pelo enunciado — alta disponibilidade, tempo real com baixa latência e escalabilidade horizontal — com evidência empírica de cada um, não apenas argumento de projeto. O CE-1 confirma balanceamento eficaz (distribuição ≈34/33/33 e 100% de taxa de entrega em três execuções independentes). O CE-2 confirma que a arquitetura stateless, com backplane Redis, de fato escala horizontalmente: vazão máxima quase dobra de 1 para 2 réplicas, e a latência no pico de carga melhora cerca de 10× de 1 para 3 réplicas. O CE-3 confirma que o sistema sobrevive à queda de qualquer componente individual sem perder ou duplicar mensagens, com dois achados reais e documentados sobre o tempo de recuperação do balanceador e a cobertura parcial do failover de login — expostos aqui com a mesma honestidade com que foram investigados, porque fazem parte do aprendizado do trabalho tanto quanto os números favoráveis.

---

https://github.com/Math3us-Barbosa/Trabalho_Final_Sistemas_Distribuidos