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
