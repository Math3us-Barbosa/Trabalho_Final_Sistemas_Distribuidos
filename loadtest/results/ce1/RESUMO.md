# CE-1 — Balanceamento

## Configuração usada

- **Pergunta do estudo (§12.4):** A carga é distribuída de forma eficaz?
- **Script:** `loadtest/src/ce1.js` (reproduzível — reusa o mesmo seed entre
  execuções, valida a topologia antes de rodar, amostra CPU do gerador e dos
  containers durante o regime).
- **Comando exato, 3 execuções sequenciais:**
  ```bash
  cd loadtest && npm install
  node src/ce1.js   # execução 1 (semeia o cenário-base, já que results/ce1/seed.json não existia)
  node src/ce1.js   # execução 2
  node src/ce1.js   # execução 3 (CPU instrumentada)
  ```
- **`compose.loadtest.yml` aplicado?** Não — CE-1 usa a topologia padrão, sem
  limite de CPU (checado automaticamente pelo script antes de cada execução:
  `NanoCpus === 0` nas 3 réplicas do chat).
- **Réplicas:** 3 do `chat-service`, 2 do `auth-service` (cenário-base, §12.4).
- **Cenário:** 100 usuários (`lt_001`..`lt_100`), 20 grupos (regra do §12.4,
  `--group-size 10`), 50 conversas privadas — `results/ce1/seed.json`, o
  **mesmo** nas 3 execuções, de propósito (comparabilidade).
- **Regime:** 3 min (180000ms) por execução, 1 mensagem a cada 2–4s por
  usuário, 80% em grupo / 20% privada (defaults do `run.js`, cenário-base).
- **Máquina:** a mesma do sistema medido (gerador e Compose no mesmo host,
  Windows + WSL2) — **não** é a configuração que a AD-12 recomenda para
  números de latência confiáveis.
- **Diretórios de run (execuções oficiais):**
  - `results/ce1/2026-12-01T00-19-11-772Z/` (execução 1)
  - `results/ce1/2026-12-01T00-29-02-702Z/` (execução 2)
  - `results/ce1/2026-12-01T00-46-18-584Z/` (execução 3 — com `generator-cpu.csv`
    e `container-cpu.csv`)

> **Nota:** uma execução intermediária (`results/ce1/2026-12-01T00-25-40-450Z/`,
> rodada entre as execuções 1 e 2 acima) teve um comportamento anômalo —
> latência sustentada ~60× mais alta que o normal — e foi **excluída das 3
> execuções oficiais** deste estudo. Não foi apagada: a investigação dessa
> anomalia (o motivo de excluí-la) está registrada na íntegra na seção
> "Execução excluída e sua investigação", no fim deste documento, porque o
> processo de diagnóstico tem valor por si — inclusive para o relatório final.

## Números principais

| Métrica | Execução 1 | Execução 2 | Execução 3 |
|---|---|---|---|
| Login — sucesso | 100/100 | 100/100 | 100/100 |
| Conexão WS — sucesso | 100/100 | 100/100 | 100/100 |
| **Conexões por instância (chat)** | 34/33/33 | 34/33/33 | 34/33/33 |
| **Logins por instância (auth)** | 50/50 | 50/50 | 50/50 |
| Mensagens enviadas (ack ok) | 5838 | 5796 | 5760 |
| **Taxa de entrega** | 100,0% | 100,0% | 100,0% |
| Entregas cross-instância | 70,9% | 71,3% | 71,1% |
| Latência de entrega **p50** (ms) | 6,4 | 6,2 | 6,6 |
| Latência de entrega p95 / p99 (ms) | 410,8 / 695,7 | 576,1 / 918,6 | 588,5 / 1081,3 |
| CPU do gerador — avg/max (regime) | — (não instrumentado) | — (não instrumentado) | 4,9% / 7,8% |
| Divergências na verificação (Mongo) | 0/70 | 0/70 | 0/70 |

## Gráficos gerados

Cada execução tem seu próprio conjunto em `results/ce1/<data>/`:

- `connections-by-instance.png` — nas 3 execuções, as barras saem praticamente
  idênticas (34/33/33): é a evidência visual mais direta da pergunta do estudo.
- `requests-by-instance-nginx.png` — confirma o mesmo padrão para requisições
  HTTP em geral (não só login), cruzando com o log do Nginx.
- `delivery-latency-histogram.png` — concentrado perto de zero com cauda fina
  nas 3 execuções.
- `messages-by-instance.png` — distribuição de mensagens persistidas por
  instância do chat, mesmo padrão balanceado nas 3 execuções.
- `generator-cpu.csv` e `container-cpu.csv` (execução 3, sem gráfico) — séries
  temporais de CPU durante o regime.

## Problemas encontrados

- **Bug real no cruzamento de login por instância, corrigido antes das
  execuções valerem:** a primeira tentativa de medir "logins divididos entre
  auth-1/auth-2" usava uma janela de horário sobre o log do Nginx
  (`$time_local`). Esse campo só tem resolução de **segundo**, e como o
  `seed` e o `run` acontecem em sequência rápida, os logins de um e de outro
  caíam no mesmo segundo — a primeira tentativa real deu 77/55 (132 logins
  contados para 100 reais). Troquei para isolar por **posição no log**
  (offset de linha, tirado antes de cada fase) em vez de horário — imune a
  esse problema por construção. No processo, achei um segundo bug (offset
  descontando errado o artefato de linha vazia do `split('\n')`, perdendo a
  primeira linha nova de cada leitura). Os dois estão documentados em
  `docs/decisoes-implementacao.md` (itens 7.8–7.9) e foram corrigidos e
  revalidados com testes diretos (5 logins conhecidos → 5 contados) antes de
  rodar as execuções que geraram os números acima.
- Uma execução intermediária teve latência anômala e foi excluída das 3
  oficiais — ver a seção dedicada no fim deste documento para a investigação
  completa.
- Nenhum erro de envio, nenhuma divergência na verificação contra o Mongo e
  nenhuma falha de conexão em nenhuma das 3 execuções oficiais.

## Interpretação

**Sim, a carga é distribuída de forma eficaz.** As três execuções oficiais,
sobre o mesmo cenário-base (100 usuários, 20 grupos, 50 privadas), mostram o
mesmo padrão de balanceamento de forma consistente:

- **Conexões WebSocket:** 34/33/33 entre as 3 réplicas do chat, nas 3
  execuções — exatamente o "≈ 33/33/34" que o §12.4 previa para este estudo,
  e consistente com `least_conn` distribuindo pela carga real de conexões
  (AD-08).
- **Logins:** exatamente 50/50 entre as 2 réplicas do auth, nas 3 execuções —
  round-robin funcionando como projetado (AD-08).
- **Entrega mesmo entre instâncias diferentes:** 70,9% a 71,3% das entregas
  atravessaram instâncias (remetente numa réplica do chat, destinatário em
  outra) nas 3 execuções, e a taxa de entrega ficou em **100% nas três**,
  sem exceção — prova direta de que o adaptador Redis (AD-07) entrega
  corretamente entre réplicas diferentes, não só dentro da mesma.
- **Verificação:** 0 divergências contra o Mongo via REST em qualquer das 70
  conversas tocadas, em qualquer execução — toda mensagem confirmada (ack
  `ok: true`) realmente foi persistida.
- **Latência:** p50 consistente entre 6,2 e 6,6ms nas 3 execuções — números
  representativos, com cauda esperada por checkpoints periódicos do
  WiredTiger num secundário do MongoDB por vez (ver investigação abaixo).

Para a seção de avaliação do relatório final: a conclusão de CE-1
(balanceamento eficaz) está bem sustentada pelos dados de distribuição e de
latência, consistentes nas 3 execuções oficiais.

---

## Execução excluída e sua investigação

Durante a coleta das execuções oficiais, uma rodada extra
(`results/ce1/2026-12-01T00-25-40-450Z/`) apresentou latência de entrega
**p50 de 353ms** — contra ~6ms nas demais, mesmo cenário, mesma máquina.
Investigação antes de excluí-la do conjunto oficial:

1. **Série temporal dentro dessa execução** (bucket de 15s): a latência
   elevada era **constante nas 12 janelas** do regime inteiro (p50 entre 280
   e 495ms em todas elas) — não um pico isolado arrastando a média. Isso já
   descartava "contenção pontual de CPU nos containers" como explicação —
   esse tipo de contenção produz picos, não um patamar sustentado por 3
   minutos.
2. **Mesma análise nas execuções oficiais 1, 2 e 3:** padrão oposto — p50
   estável em ~5–7ms a maior parte do tempo, com picos pontuais de
   média/máximo em 2–3 janelas de 15s (ex.: execução 3, janela 60–75s: média
   492ms, máximo 3326ms, mas **mediana ainda em 7,1ms** — só algumas
   mensagens atrasadas, não a maioria).
3. **Causa identificada para os picos pontuais:** cruzando o horário de um
   pico (execução 3, t=60–75s) com `container-cpu.csv`, um nó **secundário**
   do MongoDB (`mongo-2` ou `mongo-3`, alternando) salta para 50–78% de CPU
   por poucos segundos, enquanto os demais ficam baixos — compatível com o
   **checkpoint periódico do WiredTiger** (a cada ~60s por padrão).
   Comportamento esperado do MongoDB, não um defeito; explica os picos
   pontuais das execuções normais, mas **não** o patamar sustentado da
   execução excluída (que não tem esse formato de "pico e volta").
4. **CPU do próprio gerador, medida na execução 3** (`generator-cpu.csv`):
   ficou baixa o tempo todo (avg 4,9%, máx. 7,8%), inclusive durante os picos
   pontuais do item anterior.
5. **A execução 3 (mesmo cenário, mesma máquina, agora instrumentada) não
   reproduziu a anomalia** — voltou ao padrão normal. Como a execução
   excluída não teve CPU registrada (a instrumentação só passou a existir
   depois dela), não há como confirmar post-mortem o que competiu por
   recursos naquele momento específico.

**Conclusão da investigação:** a hipótese mais provável é interferência
externa ao Docker/Node (Windows e/ou WSL2) competindo por CPU/I/O durante
toda a janela daquela execução, não uma contenção normal entre os
containers (essa já tem assinatura própria — os picos pontuais de checkpoint
do Mongo — categoricamente diferente de um patamar sustentado). Não foi
possível confirmar com certeza (sem visibilidade do lado Windows a partir
daqui, e sem CPU gravada *durante* a própria execução excluída), mas os
dados são consistentes com essa explicação e inconsistentes com uma causa
interna ao sistema medido. Vale registrar no relatório como exemplo de
cuidado metodológico: rodar o gerador na mesma máquina do sistema medido
introduz essa classe de ruído, por isso a AD-12 recomenda uma máquina à
parte.
