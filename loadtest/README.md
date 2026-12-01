# loadtest

Gerador de carga próprio em Node.js (`socket.io-client` + `fetch`), fora do caminho de
produção (AD-12). Ferramentas genéricas medem o ack de quem envia; o que o relatório
precisa é a **latência de entrega até os outros membros** da conversa.

Três etapas: `seed` (cria usuários e conversas pela API pública), `run` (executa o
cenário e grava CSV/JSON por mensagem) e `report` (tabelas e gráficos).

Cenário-base (§12.4), que atende o mínimo do enunciado:
- **100 usuários** (`lt-001`…`lt-100`), **20 grupos de 10 membros** (cada usuário em
  exatamente 2 grupos, cruzados de propósito), 50 conversas privadas;
- fases: login concorrente → 100 conexões WS → 3 min de regime (1 msg a cada 2–4 s,
  80% em grupo, 20% privada) → verificação final.

Métricas: latência de login, de ack e **de entrega (p50/p95/p99)**, vazão, taxa de erro,
**taxa de entrega** (recebidas ÷ esperadas), distribuição de conexões por instância
(auto-instrumentada, sempre disponível) e, se o Docker local estiver acessível,
distribuição de requisições por `$upstream_addr` do Nginx (melhor esforço).
Roda preferencialmente em outra máquina, para não disputar CPU com o sistema medido.
Base dos estudos de caso CE-1 (balanceamento), CE-2 (escalabilidade) e CE-3 (resiliência).

## Comandos

```bash
npm install

# cenário-base (§12.4): 100 usuários, 20 grupos (groupSize=10), 50 privadas
npm run seed
npm run run        # 3 min de regime; ajuste com --regime-ms se precisar
npm run report      # lê o run mais recente em results/run-*; tabelas (report.md) + PNGs

# de outra máquina, apontando para o host do sistema:
TARGET_URL=http://<ip-do-host> npm run seed
TARGET_URL=http://<ip-do-host> npm run run

# ensaio curto (ex.: 10 usuários) — útil para validar antes do cenário completo
node src/seed.js --users 10 --group-size 3 --private-count 10 --out results/seed-trial.json
node src/run.js --seed results/seed-trial.json --out-dir results/run-trial --regime-ms 20000
node src/report.js --run-dir results/run-trial
```

`--group-size` generaliza a regra do §12.4 (blocos consecutivos + resto da divisão):
com 100 usuários e `--group-size 10` reproduz exatamente os 20 grupos do enunciado
(os dois esquemas dão grupos de 10 porque 100/10 = 10 = groupSize); com outro N, use
um `groupSize` próximo de `√N` para manter os dois esquemas com grupos de tamanho
parecido e ≥ 3 membros (§5.2).

Para o CE-2 (limite de CPU nas réplicas do chat), suba o sistema com o override:

```bash
docker compose -f docker-compose.yml -f compose.loadtest.yml up -d --build
```

## Estudos de caso (CE-1, CE-2, CE-3) e `RESUMO.md`

Cada estudo de caso tem sua própria pasta em `results/<estudo>/` (ex.:
`results/ce1/`), **versionada** — diferente de `results/run-<timestamp>/`
(saída bruta de uma execução solta, efêmera e ignorada pelo git). Ao final de
cada estudo, copie [`../RESUMO-template.md`](../RESUMO-template.md) para
`results/<estudo>/RESUMO.md` e preencha as 5 seções com dados reais:
configuração usada, números principais, gráficos gerados, problemas
encontrados e interpretação.

Esses `RESUMO.md` (mais `docs/decisoes-implementacao.md`) são a base
direta da seção de avaliação do relatório final — escreva pensando nisso.

### CE-1 — Balanceamento (feito)

```bash
node src/ce1.js   # reproduzível: reusa o mesmo seed entre execuções,
                   # valida a topologia (3 chat + 2 auth, sem limite de CPU)
                   # antes de rodar, salva em results/ce1/<data>/
                   # (generator-cpu.csv e container-cpu.csv também, via
                   # src/sampleContainerCpu.js — processo à parte, de
                   # propósito, para não distorcer o que está medindo)
```

Resultado de 3 execuções e a interpretação completa:
[`results/ce1/RESUMO.md`](results/ce1/RESUMO.md).

### CE-2 — Escalabilidade (feito)

```bash
docker compose -f docker-compose.yml -f compose.loadtest.yml up -d --build

# ensaio rápido de calibração (só 1 réplica, poucos degraus) antes do teste completo
node src/ce2.js --calibrate --steps 10,40,70,100 --step-ms 40000 \
  --min-interval-ms 150 --max-interval-ms 350

# teste completo: 1, 2 e 3 réplicas, mesmos degraus
node src/ce2.js --steps 10,25,40,55,70,85,100 --step-ms 40000 --settle-ms 3000 \
  --min-interval-ms 150 --max-interval-ms 350
```

Reproduzível: reusa `results/ce1/seed.json`, controla o número de réplicas do
chat com `docker stop`/`docker start` (mesma técnica do CE-3), confirma o limite
de CPU do `compose.loadtest.yml` antes de cada configuração, e ramp-a o número
de usuários ativos em degraus. Resultado e interpretação completa (inclusive
por que a cadência padrão do cenário-base não satura 0.5 CPU com só 100
usuários): [`results/ce2/RESUMO.md`](results/ce2/RESUMO.md).

### CE-3 — Resiliência (feito)

```bash
node src/ce3.js --rodada chat-kill           # docker stop chat-2 durante o regime
node src/ce3.js --rodada mongo-primary-kill  # docker stop no primário do Mongo durante o regime
node src/ce3.js --rodada auth-login-kill     # docker stop auth-1 durante o login em massa
```

Reproduzível: reusa `results/ce1/seed.json`, injeta a falha de verdade via
`docker stop`/`docker start`, mede tempo de recuperação e confere
perdas/duplicatas via REST contra o Mongo. Cada rodada salva em
`results/ce3/<rodada>/<data>/`. Resultado das 3 rodadas e a interpretação
completa (inclusive achados reais sobre `least_conn` e `proxy_next_upstream`):
[`results/ce3/RESUMO.md`](results/ce3/RESUMO.md).
