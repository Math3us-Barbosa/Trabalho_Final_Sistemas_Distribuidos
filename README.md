# Sistema de Chat Distribuído

Trabalho final de **Sistemas Distribuídos** — CEFET-MG, 2026/1, Profa. Michelle Hanne.

Plataforma de chat em tempo real com conversas privadas (1:1) e em grupo (1:N),
construída como arquitetura distribuída: dois microsserviços independentes e
replicados, gateway com balanceamento de carga, persistência poliglota com o banco
de mensagens replicado e um backplane Pub/Sub para entrega entre instâncias.

## Documentação

- [`docs/architecture.md`](docs/architecture.md) — especificação arquitetural v2.
  **Fonte da verdade**: decisões, modelo de dados, fluxos, contrato de APIs (§7.1),
  estratégia de testes e rastreabilidade de requisitos.
- [`docs/enunciado.md`](docs/enunciado.md) — enunciado oficial transcrito.
- [`CLAUDE.md`](CLAUDE.md) — convenções de desenvolvimento e comandos.

## Componentes

| Pasta | O que é | Réplicas |
|---|---|---|
| [`auth-service/`](auth-service/) | Autenticação e ciclo de vida do usuário (Express + PostgreSQL) | 2 |
| [`chat-service/`](chat-service/) | Conversas, grupos e mensagens (Express + Socket.IO + MongoDB rs0) | 3 |
| [`frontend/`](frontend/) | SPA de chat responsiva (React + Vite) | estático |
| [`gateway/`](gateway/) | Nginx: ponto único de entrada, balanceamento HTTP/WS, serve a SPA | 1 |
| [`loadtest/`](loadtest/) | Gerador de carga próprio (100 usuários, 20 grupos) | — |
| [`e2e/`](e2e/) | Testes ponta a ponta com Playwright | — |

Infraestrutura: PostgreSQL (1), MongoDB em replica set (3 nós + `mongo-init`),
Redis (1). Total de 12 containers em Docker Compose.

## Como rodar

Pré-requisitos: Docker e Docker Compose; Node.js LTS para rodar os testes fora dos containers.

```bash
cp .env.example .env   # ajuste os segredos antes de subir
docker compose up -d --build
docker compose ps      # todos os serviços devem ficar "healthy"
```

Acesse `http://localhost/` para a interface. É a única porta publicada no host
(§11) — todo o resto fala pela rede interna do Compose.

Os comandos de cada suíte de testes ficam em [`CLAUDE.md`](CLAUDE.md#comandos),
preenchidos a cada fase.

## Estado atual

Sistema funcional de ponta a ponta: backend (auth + chat, REST e WebSocket
multi-instância), gateway e frontend com tempo real ligado (Socket.IO, mensagem
otimista, recuperação após reconexão). Faltam os testes E2E, o gerador de carga e
o relatório final, que são as próximas fases.
