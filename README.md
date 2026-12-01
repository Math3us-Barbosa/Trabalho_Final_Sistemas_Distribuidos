# Sistema de Chat Distribuído

Trabalho final de **Sistemas Distribuídos** — CEFET-MG, 2026/1, Profa. Michelle Hanne.

Plataforma de chat em tempo real com conversas privadas (1:1) e em grupo (1:N),
construída como arquitetura distribuída: dois microsserviços independentes e
replicados, gateway com balanceamento de carga, persistência poliglota com o banco
de mensagens replicado e um backplane Pub/Sub para entrega entre instâncias.

[![CI](https://github.com/Math3us-Barbosa/Trabalho_Final_Sistemas_Distribuidos/actions/workflows/ci.yml/badge.svg)](https://github.com/Math3us-Barbosa/Trabalho_Final_Sistemas_Distribuidos/actions/workflows/ci.yml)

## Documentação

- [`docs/architecture.md`](docs/architecture.md) — especificação arquitetural v2.
  **Fonte da verdade**: decisões, modelo de dados, fluxos, contrato de APIs (§7.1),
  estratégia de testes e rastreabilidade de requisitos.
- [`docs/enunciado.md`](docs/enunciado.md) — enunciado oficial transcrito.
- [`docs/decisoes-implementacao.md`](docs/decisoes-implementacao.md) — decisões e
  achados reais do processo de implementação (o que divergiu ou detalhou a
  arquitetura, e por quê).
- [`docs/Trabalho_Final_SD_Matheus_Pablo_Guilherme.docx`](docs/Trabalho_Final_SD_Matheus_Pablo_Guilherme.docx) —
  relatório final (≤ 10 páginas).
- [`CLAUDE.md`](CLAUDE.md) — convenções de desenvolvimento e comandos.

## Componentes

| Pasta | O que é | Réplicas |
|---|---|---|
| [`auth-service/`](auth-service/) | Autenticação e ciclo de vida do usuário (Express + PostgreSQL) | 2 |
| [`chat-service/`](chat-service/) | Conversas, grupos e mensagens (Express + Socket.IO + MongoDB rs0) | 3 |
| [`frontend/`](frontend/) | SPA de chat responsiva (React + Vite) | estático |
| [`gateway/`](gateway/) | Nginx: ponto único de entrada, balanceamento HTTP/WS, serve a SPA | 1 |
| [`loadtest/`](loadtest/) | Gerador de carga próprio (100 usuários, 20 grupos) + estudos de caso CE-1/CE-2/CE-3 | — |
| [`e2e/`](e2e/) | Testes ponta a ponta com Playwright | — |

Infraestrutura: PostgreSQL (1), MongoDB em replica set (3 nós + `mongo-init`),
Redis (1). Total de 12 containers em Docker Compose.

## Como subir o sistema

Pré-requisitos: Docker e Docker Compose; Node.js LTS para rodar testes e scripts
fora dos containers.

```bash
cp .env.example .env   # ajuste os segredos antes de qualquer uso real
docker compose up -d --build
docker compose ps      # todos os 12 serviços devem ficar "healthy"
```

Acesse `http://localhost/` para a interface. É a **única porta publicada no
host** (§11) — todo o resto (bancos, Redis, réplicas individuais) só fala pela
rede interna do Compose.

Para derrubar tudo: `docker compose down` (acrescente `-v` só se quiser apagar
os dados dos bancos — normalmente não é o que você quer).

### Variante: CE-2 (limite de CPU nas réplicas do chat)

O estudo de escalabilidade precisa de um limite de CPU por réplica do
`chat-service`, aplicado como *override* do Compose:

```bash
docker compose -f docker-compose.yml -f compose.loadtest.yml up -d --build
```

Para voltar ao normal depois do estudo, suba só com `docker-compose.yml`
(primeiro comando desta seção) de novo.

## Como rodar cada suíte de testes

| Suíte | Precisa do Compose de pé? | Comando |
|---|---|---|
| Lint (ESLint, repositório inteiro) | Não | `npm install && npm run lint` (na raiz) |
| Unitários — `auth-service` | Não (repositórios/dependências fake) | `cd auth-service && npm install && npm test` |
| Unitários — `chat-service` | Não (Mongo/Redis/Socket.IO fake) | `cd chat-service && npm install && npm test` |
| Integração | **Sim**, Compose completo | `docker compose up -d --build`<br>`cd chat-service && npm run test:integration` |
| E2E (Playwright) | **Sim**, Compose completo (gateway incluso) | `docker compose up -d --build`<br>`cd e2e && npm install && npx playwright install chromium && npm test` |
| Smoke test manual (login → conectar → enviar → receber) | **Sim** | `cd chat-service && npm run smoke` |

Lint e os dois unitários rodam a cada push no GitHub Actions
([`.github/workflows/ci.yml`](.github/workflows/ci.yml)). Integração e E2E
precisam de infraestrutura real (derrubam/reiniciam containers, levam minutos),
então rodam **sob demanda**, não a cada push (§12.5 do `architecture.md`).

Detalhes de cada suíte (o que cada uma cobre e por quê) estão em
[`CLAUDE.md`](CLAUDE.md#comandos).

## Como executar os estudos de caso (carga)

Todos reusam o mesmo cenário-base (100 usuários, 20 grupos, 50 conversas
privadas) e salvam resultado reproduzível em `loadtest/results/<estudo>/`
(versionado — é a base da seção de avaliação do relatório final).

```bash
cd loadtest && npm install
```

**CE-1 — Balanceamento** (a carga é distribuída de forma eficaz?):

```bash
docker compose up -d --build   # topologia padrão, sem limite de CPU
node src/ce1.js
```

**CE-2 — Escalabilidade** (adicionar réplicas aumenta a capacidade?):

```bash
docker compose -f docker-compose.yml -f compose.loadtest.yml up -d --build
node src/ce2.js --calibrate --steps 10,40,70,100 --step-ms 40000 \
  --min-interval-ms 150 --max-interval-ms 350   # ensaio rápido de calibração
node src/ce2.js --steps 10,25,40,55,70,85,100 --step-ms 40000 --settle-ms 3000 \
  --min-interval-ms 150 --max-interval-ms 350   # teste completo: 1, 2 e 3 réplicas
```

**CE-3 — Resiliência** (o serviço continua com falha de componentes?):

```bash
docker compose up -d --build
node src/ce3.js --rodada chat-kill           # docker stop numa réplica do chat durante o regime
node src/ce3.js --rodada mongo-primary-kill  # docker stop no primário do MongoDB
node src/ce3.js --rodada auth-login-kill     # docker stop numa réplica do auth durante login em massa
```

Cada estudo grava CSVs, gráficos PNG e um `RESUMO.md` com os números e a
interpretação: [`results/ce1/RESUMO.md`](loadtest/results/ce1/RESUMO.md),
[`results/ce2/RESUMO.md`](loadtest/results/ce2/RESUMO.md),
[`results/ce3/RESUMO.md`](loadtest/results/ce3/RESUMO.md). Depois de rodar o
CE-2, lembre de voltar ao Compose sem limite de CPU
(`docker compose -f docker-compose.yml up -d --build`).

Mais detalhes (cenário completo, geração de gráficos a partir de um run solto)
em [`loadtest/README.md`](loadtest/README.md).

## Estado atual

Sistema completo e funcional: backend (auth + chat, REST e WebSocket
multi-instância), gateway, frontend com tempo real ligado, e as quatro suítes de
teste (unitário, integração, E2E, carga) passando. Os três estudos de caso
(CE-1 Balanceamento, CE-2 Escalabilidade, CE-3 Resiliência) foram executados e
documentados, e o relatório final está escrito. CI (lint + unitários) roda a
cada push.
