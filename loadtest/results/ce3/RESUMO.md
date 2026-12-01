# CE-3 — Resiliência

## Configuração usada

- **Pergunta do estudo (§12.4):** O serviço continua com falha de componentes?
- **Script:** `loadtest/src/ce3.js --rodada <chat-kill|mongo-primary-kill|auth-login-kill>`.
  Diferente do CE-1, usa `reconnection: true` nos sockets (como um cliente real,
  §6.6) e reenvia mensagens com o **mesmo** `clientMsgId` quando falham (§8).
- **Seed:** `results/ce1/seed.json` (mesmo cenário-base do CE-1, reaproveitado).
- **Regime (rodadas chat-kill e mongo-primary-kill):** 90s, falha injetada aos 20s,
  componente restaurado 20s depois de a falha "assentar" — mais curto que o
  cenário-base de 3 min do CE-1 de propósito: o foco aqui é a janela de
  falha/recuperação, não vazão sustentada.
- **Comandos exatos:**
  ```bash
  node src/ce3.js --rodada chat-kill
  node src/ce3.js --rodada mongo-primary-kill
  node src/ce3.js --rodada auth-login-kill
  ```
- **Diretórios de run:**
  - `results/ce3/chat-kill/2026-12-01T01-09-37-334Z/`
  - `results/ce3/mongo-primary-kill/2026-12-01T01-11-32-913Z/`
  - `results/ce3/auth-login-kill/2026-12-01T01-19-43-038Z/`

## Números principais

| Rodada | Tempo de recuperação | Mensagens perdidas | Mensagens duplicadas |
|---|---|---|---|
| (a) `chat-kill` | **22,4s** (mediana de 33 reconexões; min 21,6s, max 23,5s) | 0 / 2614 | 0 |
| (b) `mongo-primary-kill` | **11,6s** (de `docker stop` até novo primário eleito e confirmado) | 0 / 2491 | 0 |
| (c) `auth-login-kill` | ~0,55s de pico (ver abaixo) | — (rodada não envolve mensagens) | — |

**(a) chat-kill:** 33 usuários estavam conectados a `chat-2` no momento da queda
(de 100 total, distribuição 34/33/33 — bate com o CE-1). Todos os 33 reconectaram
em outra instância; mediana 22,4s até a reconexão (ver "Problemas encontrados"
para o motivo de não ser "poucos segundos" como o §10.1 sugere). **0 mensagens
perdidas, 0 duplicadas**, confirmado via REST contra o Mongo.

**(b) mongo-primary-kill:** primário inicial `mongo-2`; após o `docker stop`,
novo primário (`mongo-1`) eleito e confirmado 11,6s depois (medido de fora, via
`rs.status()`). **0 perdidas, 0 duplicadas** — e, mais que isso, **nenhuma das
2491 mensagens precisou de mais de uma tentativa de envio** (`attempts=1` em
todas): do ponto de vista do protocolo, nenhuma escrita chegou a falhar de
verdade. A latência elevada registrada durante a janela é discutida em
"Problemas encontrados" — há indícios de que parte dela é um artefato do
próprio gerador, não atraso real do servidor.

**(c) auth-login-kill:** dos 100 logins em massa, a primeira execução terminou
**100/100**; uma repetição, para validar o gráfico, deu **96/100** (ver
"Problemas encontrados" — achado real, mantido, não descartado em favor do
resultado "mais bonito"). O pico de latência (p50 ~550ms no primeiro bucket de
100ms, caindo para ~390-400ms de patamar) é visível no gráfico.

## Gráficos gerados

- `results/ce3/chat-kill/.../ack-latency-over-time.png` — pico nítido na janela
  40-45s (p50 sobe a 1817ms), baseline ~6-9ms antes e depois.
- `results/ce3/mongo-primary-kill/.../ack-latency-over-time.png` — pico na
  janela 45s (p50 657ms); ver "Problemas encontrados" (item 6) — parte desse
  pico é o próprio gerador bloqueando a si mesmo, não atraso real do Mongo.
- `results/ce3/auth-login-kill/.../login-latency-over-time.png` — bucket de
  100ms (a janela inteira dura ~1,3s; um bucket maior colapsaria tudo numa
  barra só — ajustado depois de notar isso no primeiro gráfico gerado).

## Problemas encontrados

Esta rodada teve mais bugs reais do que qualquer outra até agora — registrados
em detalhe em `docs/decisoes-implementacao.md` (itens 7.12–7.16):

1. **Bug de sequenciamento em `auth-login-kill`:** a primeira versão disparava
   o `docker stop auth-1` num `setTimeout(1500ms)` sem aguardar — mas 100
   logins concorrentes terminam em menos de 1s neste ambiente, então o stop
   disparava **depois** de todo o login já ter terminado (sem nenhuma
   sobreposição real), e o evento correspondente nem chegava a ser escrito no
   CSV (race com o fechamento do arquivo). Corrigido sequenciando de verdade:
   inicia os logins sem aguardar, espera um `delay` curto, **aguarda** o
   `docker stop` (bloqueante) retornar, só então aguarda o restante dos logins.
2. **Bug no leitor de CSV:** uma mensagem de erro de `JSON.parse` (ao tentar
   interpretar uma página de erro HTML do Nginx como JSON) continha uma quebra
   de linha de verdade. O leitor de CSV cortava o arquivo por linha **antes**
   de respeitar aspas, então essa quebra partiu uma linha em várias, deslocando
   todas as colunas dali em diante e produzindo um gráfico com uma barra
   "NaNms". Corrigido com um parser que processa o arquivo inteiro de uma vez,
   ciente de aspas (inclusive com `\n` dentro delas).
3. **Bug na medição do tempo de recuperação do Mongo:** a primeira versão media
   só o tempo de sondagem (`rs.status()`) **depois** que `docker stop` já tinha
   retornado — 1210ms. O tempo real, do instante em que a falha foi decidida até
   o novo primário confirmado, foi **11590ms** (bem mais perto da estimativa do
   próprio `architecture.md`, §AD-11: "eleição automática, por eleição, em
   ~10–12s"). A diferença é o próprio `docker stop` levando um tempo para
   derrubar o container de fato — hipótese mais provável: o grace period padrão
   do Docker (SIGTERM, até 10s antes do SIGKILL), não confirmada com 100% de
   certeza (não consegui extrair do log do `mongod` o instante exato do
   desligamento), mas consistente com o comportamento documentado do Docker.
4. **Achado real (não um bug): `least_conn` pode rotear de volta para o
   backend que acabou de cair.** Cruzando o log do Nginx durante a janela de
   recuperação do `chat-kill`, várias tentativas de reconexão foram roteadas
   para `chat-2` (que tinha acabado de cair) **depois** da queda, com
   `connect() failed` + `upstream server temporarily disabled` — porque
   `least_conn` vê `chat-2` com **zero conexões** (todas morreram com ele) e o
   prefere, até o healthcheck passivo (`max_fails=3 fail_timeout=10s`)
   finalmente excluí-lo. É isso que explica os ~22s de recuperação, bem mais
   que os "poucos segundos" que o §10.1 do `architecture.md` sugere — não é
   uma falha do sistema (nenhuma mensagem foi perdida), mas é uma limitação
   real do desenho de balanceamento que vale citar no relatório.
5. **Achado real: `proxy_next_upstream` não cobre 100% dos casos em
   `auth-login-kill`.** Rodando a rodada duas vezes: a primeira deu 100/100
   logins concluídos; a segunda deu **96/100**, com 4 falhas reais (erro de
   parsing: a resposta foi uma página HTML de erro do Nginx, não JSON). As 4
   falhas aconteceram com requisições que já estavam **em voo** para `auth-1`
   no exato instante em que ele caiu (conexão TCP já estabelecida, não uma
   tentativa nova) — `proxy_next_upstream` cobre bem o caso de uma conexão
   nova encontrando o backend já morto (retry transparente), mas não garante
   reenvio para uma requisição que já estava em andamento quando o backend
   caiu no meio. Isso contraria um pouco a leitura mais otimista de
   "logins concluídos pela outra réplica" do §12.4 — na prática, uma fração
   pequena mas real de requisições em voo pode falhar.
6. **Ressalva metodológica real, confirmada: a latência do `mongo-primary-kill`
   está contaminada pelo próprio gerador bloquear a si mesmo.** Ao conferir
   quais mensagens tiveram a maior `ackLatencyMs` (até 4,7s), todas tinham
   `attempts=1` — ou seja, a escrita teve sucesso na primeira tentativa, mas o
   `ack` demorou segundos para ser processado pelo gerador. Isso só faz
   sentido se o **event loop do processo gerador** ficou bloqueado por um
   tempo: `waitForNewPrimary` sonda `rs.status()` a cada 500ms via
   `execFileSync` (que bloqueia o processo que chama) **dentro do mesmo
   processo** que está, ao mesmo tempo, tentando enviar mensagens e processar
   acks — exatamente o problema que o CE-1 já tinha encontrado e corrigido
   para a amostragem de CPU (item 7.11 do `decisoes-implementacao.md`), só
   que `ce3.js` ainda não aplica essa correção para `waitForNewPrimary` nem
   para `dockerStart`/`waitUntilHealthy` na restauração. Consequência prática:
   os **0 retries e 0 perdas/duplicatas são dados confiáveis** (não dependem
   de medir latência, só de contar o que foi persistido), mas os **números de
   latência** desta rodada específica superestimam o atraso real imposto pela
   queda do Mongo — parte do que foi medido é o próprio script de teste
   travando a si mesmo, não o sistema sob teste. Não corrigido nesta rodada
   (ficaria para uma versão futura de `ce3.js` que rode a sondagem em
   processo separado, como `sampleContainerCpu.js` já faz).
7. Nenhuma perda nem duplicação de mensagem em nenhuma das rodadas com envio —
   mesmo com todos os problemas acima, a garantia de integridade (persistir
   antes de publicar, idempotência por `clientMsgId`) se manteve.

## Interpretação

**Sim, o serviço continua com falha de componentes — com uma ressalva real
sobre o tempo de recuperação do chat, e uma ressalva menor sobre login em
massa durante a queda do auth.**

- **(a) Queda de uma réplica do chat:** o sistema se recupera **sem perder
  nem duplicar nenhuma mensagem**, mas o tempo de reconexão observado (mediana
  22,4s) é significativamente maior que a expectativa qualitativa do
  `architecture.md` ("conexões migram em segundos", §10.1/§12.4). A causa
  identificada é uma interação real entre `least_conn` e o healthcheck
  passivo do Nginx: o backend recém-caído parece ter "menos conexões" e
  continua recebendo novas tentativas até ser excluído por `max_fails`. Vale
  para o relatório como uma limitação real e específica, não apenas uma
  afirmação genérica de resiliência.
- **(b) Queda do primário do MongoDB:** eleição automática confirmada em
  ~11,6s (do instante da falha até o novo primário eleito, medido de fora via
  `rs.status()`) — **dentro** da faixa que o próprio `architecture.md`
  estimava (10-12s, AD-11). Mais revelador ainda: **nenhuma das 2491
  mensagens precisou de reenvio** (`attempts=1` em todas) — ou seja, do ponto
  de vista do protocolo, a troca de primário não chegou a derrubar nenhuma
  escrita. Isso é uma evidência de resiliência mais forte do que "reenviou e
  não duplicou" (§8): sugere que, no tempo em que o gerador levou para notar
  qualquer problema, o sistema já tinha resolvido sozinho. A latência elevada
  registrada durante a janela é, em parte, um artefato do próprio gerador
  (ver "Problemas encontrados", item 6) — não deve ser lida como o atraso
  real imposto pela queda do Mongo.
- **(c) Queda do auth durante login em massa:** o Nginx faz failover
  transparente para a maioria das requisições (round-robin + `proxy_next_upstream`
  cobrem o caso comum), mas uma repetição da rodada revelou que uma fração
  pequena de requisições **já em andamento** no instante exato da queda pode
  retornar um erro bruto do Nginx em vez de ser reencaminhada — o cliente
  (frontend/gerador) precisaria tratar esse caso tentando de novo por conta
  própria, algo que a arquitetura não detalha explicitamente para o caminho
  REST (só para mensagens via WebSocket, §8).

Para o relatório final: CE-3 sustenta a conclusão de "o sistema continua
operando e não perde dados sob falha", mas com nuances importantes que valem
ser citadas honestamente — especialmente o tempo real de recuperação do chat
(bem mais alto que a expectativa qualitativa) e a cobertura parcial do
failover de login para requisições em voo.
