# Relatório de carga — results/ce1/2026-12-01T00-46-18-584Z

Gerado em 2026-12-01T00:49:28.620Z.

## Login
- Taxa de sucesso: 100.0% (100/100)

| Métrica | n | p50 | p95 | p99 | min | max |
|---|---|---|---|---|---|---|
| Login (ms) | 100 | 148.7 | 523.5 | 698.1 | 95.8 | 701.6 |

## Conexão WebSocket (§6.2)
- Taxa de sucesso de conexão: 100.0% (100/100)

| Métrica | n | p50 | p95 | p99 | min | max |
|---|---|---|---|---|---|---|
| Conexão (ms) | 100 | 39.2 | 69.5 | 71.6 | 28.2 | 72.3 |

### Distribuição de conexões por instância (gráfico: connections-by-instance.png)

| Instância | Conexões |
|---|---|
| chat-1 | 34 |
| chat-2 | 33 |
| chat-3 | 33 |

## Envio e entrega de mensagens (§8, §12.4)
- Taxa de erro no envio: 0.00% (0/5760)
- Taxa de entrega (entregas recebidas ÷ esperadas): 100.0% (45808/45808)
- Vazão — mensagens persistidas/s: 32.37 | entregas/s: 257.40
- Mensagens por tipo de conversa: group=5006, private=754

| Métrica | n | p50 | p95 | p99 | min | max |
|---|---|---|---|---|---|---|
| Ack (ms) | 5760 | 6.0 | 592.7 | 1106.3 | 4.5 | 3326.7 |
| Entrega (ms) | 45808 | 6.6 | 588.5 | 1081.3 | 4.3 | 3330.3 |

Gráficos: `ack-latency-histogram.png`, `delivery-latency-histogram.png`, `messages-by-instance.png`.

### Requisições HTTP por instância (cruzamento com o log do Nginx, melhor esforço)

| Instância | Requisições |
|---|---|
| auth-1 | 1471 |
| auth-2 | 1471 |
| chat-1 | 1008 |
| chat-2 | 999 |
| chat-3 | 994 |

Gráfico: `requests-by-instance-nginx.png`.

## Verificação final (contagem persistida no MongoDB, via REST)
- Conversas verificadas: 70 | divergências: 0

Nenhuma divergência: toda mensagem com ack positivo foi encontrada no histórico via REST.
