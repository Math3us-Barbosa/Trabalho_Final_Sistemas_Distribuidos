# Trabalho Final — Sistemas Distribuídos (CEFET-MG)

**Sistema de Chat Distribuído**
**Professora:** Michelle Hanne
**Período:** 2026/1

> Transcrição do enunciado oficial (`SD_TP_Final_2026.pdf`). A regra de modalidade do trabalho
> foi omitida de propósito: a realização **em trio** está confirmada pela professora e o grupo
> tem 3 integrantes. Observações do grupo, que não fazem parte do enunciado, estão separadas
> no final do documento.

---

## 1. Objetivos

O objetivo principal é construir uma **plataforma de comunicação em tempo real** que permita que múltiplos usuários troquem mensagens instantâneas de forma confiável e eficiente. O sistema deve ser projetado com uma **arquitetura distribuída** para garantir:

- **Alta Disponibilidade:** continuidade do serviço mesmo em caso de falha de um ou mais componentes.
- **Comunicação em Tempo Real:** baixa latência na entrega das mensagens entre os usuários.
- **Escalabilidade Horizontal:** capacidade de adicionar mais recursos (servidores) para lidar com um volume crescente de usuários e mensagens.

Além da implementação, o programa deve ser testado, **rodando os estudos de caso**. Deve ser preparado um **relatório com no máximo 10 páginas**, contendo:

- as decisões de projeto e de implementação das funcionalidades especificadas;
- a avaliação dos estudos de caso;
- a **URL do código-fonte** da implementação.

Outras regras:

- A apresentação deverá ser realizada em sala de aula no dia específico da entrega.
- A linguagem de programação adotada na solução é uma decisão de projeto.

---

## 2. Requisitos Mínimos

A arquitetura do sistema deve ser **claramente distribuída** e atender aos seguintes requisitos:

### 2.1 Microsserviços

A aplicação deve ser dividida em, **no mínimo, dois serviços independentes**:

- **Serviço de Autenticação/Usuário:** responsável por gerenciar o **ciclo de vida do usuário**, incluindo login e senha (autenticação).
- **Serviço de Mensagens/Chat:** responsável pela lógica de envio, recebimento, armazenamento e transmissão de mensagens em tempo real.

### 2.2 Comunicação Assíncrona (Tempo Real)

Utilização de tecnologias que suportem comunicação **push e persistente** (ex.: WebSockets) para o chat em si.

### 2.3 Banco de Dados (DB)

O sistema deve utilizar, **no mínimo, um banco de dados** para persistência de dados de usuários e mensagens.

### 2.4 Replicação e Balanceamento

Garantir que existam **réplicas atualizadas da aplicação**, bem como o **funcionamento eficaz do balanceamento de carga** dos servidores.

### Recomendação

Utilizar um DB **relacional** para dados de usuário e/ou um DB **NoSQL (ou de tempo real)** para mensagens, para otimizar a velocidade de escrita/leitura do chat.

---

## 3. Implementação e Testes

A implementação da solução deverá contemplar:

### 3.1 Front-end (Interface do Usuário)

Desenvolver uma interface de usuário **responsiva** para a interação do usuário.

Deve apresentar uma interface de chat clara, mostrando:

- a **lista de conversas**;
- a **área de visualização/envio de mensagens** em tempo real.

### 3.2 Comunicação e Mensagens

- O serviço de mensagens deve suportar a troca de mensagens **1:1 (privadas)** entre usuários e **1:N (vários destinatários)**.
- O sistema deve suportar a **criação de grupos**.
- Deve haver persistência dos dados e mensagens: **nome do grupo, usuários participantes, data/hora e mensagem**.
- As mensagens devem ser **persistidas no banco de dados para histórico**.
- Implementar a lógica de **transmissão em tempo real** (ex.: usando WebSockets ou similar) para que as mensagens sejam entregues instantaneamente.

### 3.3 Plano de Testes (relação mínima)

| Tipo de teste | Objetivo e descrição |
|---|---|
| **Testes unitários** | Cobrir a lógica de negócios central dos microsserviços. Exemplos: validação de credenciais de login, persistência correta de mensagens no banco de dados. |
| **Testes de integração** | Verificar a comunicação correta e o fluxo de dados entre os componentes. Inclui: (1) comunicação entre o Serviço de Autenticação e o Serviço de Mensagens (ex.: autenticar e, em seguida, enviar uma mensagem); (2) comunicação do front-end com os serviços de backend. |
| **Teste de concorrência/carga** | Simular múltiplos usuários (**mínimo de 100 usuários simultâneos e 20 grupos**) fazendo login e trocando mensagens. Objetivo: **provar a escalabilidade horizontal e o funcionamento eficaz do balanceamento de carga.** |

---

## 4. Resumo dos Requisitos

> Resumo derivado do enunciado acima, para referência rápida. Em caso de dúvida, vale o texto das seções 1–3.

### Funcionais

- Autenticação de usuários (login e senha) e gestão do ciclo de vida do usuário.
- Troca de mensagens privadas (1:1).
- Troca de mensagens para vários destinatários (1:N), com criação de grupos.
- Persistência de nome do grupo, participantes, data/hora e conteúdo das mensagens (histórico).
- Entrega de mensagens em tempo real.
- Interface de chat responsiva com lista de conversas e área de visualização/envio.

### Não funcionais

- Arquitetura claramente distribuída.
- Mínimo de dois microsserviços independentes (Autenticação/Usuário e Mensagens/Chat).
- Alta disponibilidade: o serviço continua mesmo com falha de um ou mais componentes.
- Baixa latência na entrega das mensagens.
- Escalabilidade horizontal (adicionar servidores).
- Replicação (réplicas atualizadas da aplicação) e balanceamento de carga eficaz.
- Pelo menos um banco de dados (recomendação: relacional para usuários, NoSQL para mensagens).
- Comunicação push e persistente (WebSockets ou similar).
- Testes unitários, de integração e de carga (≥ 100 usuários simultâneos e 20 grupos).
- Relatório de no máximo 10 páginas, com URL do repositório.
- Apresentação em sala na data da entrega.

---

## 5. Observações do grupo (não fazem parte do enunciado)

- **Formação do grupo:** **3 integrantes**. A realização em trio está confirmada pela professora.
- **Interpretação de "réplicas atualizadas da aplicação" (§2.4):** *pendência a confirmar com a professora.* A arquitetura adota a leitura mais exigente: réplicas dos serviços de aplicação **e** replicação dos dados de mensagens (ver `architecture.md`, AD-11).
- **Diferenças em relação à versão anterior deste arquivo** (herdada de outro semestre): o teste de carga passou de 10 para **100 usuários e 20 grupos**; o relatório passou de 5 para **10 páginas**; foram incluídos o requisito de **Replicação e Balanceamento**, a exigência de **criação de grupos** com os dados a persistir e as **definições** de alta disponibilidade, tempo real e escalabilidade.
