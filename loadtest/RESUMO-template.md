<!--
  TEMPLATE — copiar para loadtest/results/<estudo>/RESUMO.md ao final
  de cada estudo de caso (CE-1, CE-2, CE-3...). Preencher as 5 seções
  com dados reais do(s) run(s) daquele estudo; nunca deixar um
  placeholder sem substituir. Este arquivo (loadtest/RESUMO-template.md)
  fica fora de loadtest/results/ de propósito, porque essa pasta é
  ignorada pelo git (.gitignore) — o template precisa ser versionado.
  Ver a convenção completa em loadtest/README.md e em
  docs/decisoes-implementacao.md (seção "Como manter este documento").
-->

# <ID do estudo> — <nome> (ex.: CE-1 — Balanceamento)

## Configuração usada

- Pergunta do estudo (copiar da tabela do §12.4):
- Comando(s) exato(s) rodado(s) (`seed`/`run`/`report`, com todos os `--flags`):
- `compose.loadtest.yml` aplicado? (sim/não — relevante no CE-2):
- Número de réplicas do chat / auth no momento do teste:
- Diretório(s) de run correspondente(s) (`results/run-<timestamp>/`):
- Máquina onde o gerador rodou (mesma do sistema medido, ou separada — AD-12):

## Números principais

<!-- Copiar da tabela do report.md de cada run envolvido. Se o estudo
     compara múltiplas configurações (ex.: CE-2 com 1/2/3 réplicas),
     usar uma tabela com uma linha por configuração. -->

| Métrica | Valor |
|---|---|
| Taxa de sucesso de login | |
| Taxa de sucesso de conexão | |
| Taxa de erro no envio | |
| Taxa de entrega | |
| Latência de entrega p50/p95/p99 | |
| Vazão (mensagens persistidas/s) | |
| Distribuição por instância | |
| Divergências na verificação (Mongo) | |

## Gráficos gerados

<!-- Listar os arquivos PNG relevantes (do(s) run(s) usado(s)), com uma
     legenda de uma linha dizendo o que cada um mostra para ESTE estudo
     especificamente (não repetir a legenda genérica do report.md). -->

-

## Problemas encontrados

<!-- Qualquer coisa que não saiu como esperado rodando de verdade:
     erros, comportamento inesperado, necessidade de reexecutar,
     limitação do ambiente (ex.: gerador na mesma máquina). Se nada
     surpreendeu, diga isso explicitamente — não omita a seção. -->

-

## Interpretação

<!-- A resposta à pergunta do estudo, argumentada com os números acima.
     É este texto (mais os números e gráficos) que vira a seção de
     avaliação do relatório final — escrever já pensando nisso. -->
