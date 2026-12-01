# Relatório de carga — results/ce1/2026-12-01T00-25-40-450Z

Gerado em 2026-12-01T00:28:50.479Z.

## Login
- Taxa de sucesso: 100.0% (100/100)

| Métrica | n | p50 | p95 | p99 | min | max |
|---|---|---|---|---|---|---|
| Login (ms) | 100 | 178.4 | 332.9 | 679.9 | 113.2 | 727.8 |

## Conexão WebSocket (§6.2)
- Taxa de sucesso de conexão: 100.0% (100/100)

| Métrica | n | p50 | p95 | p99 | min | max |
|---|---|---|---|---|---|---|
| Conexão (ms) | 100 | 47.0 | 84.7 | 92.0 | 22.5 | 94.4 |

### Distribuição de conexões por instância (gráfico: connections-by-instance.png)

| Instância | Conexões |
|---|---|
| chat-1 | 34 |
| chat-2 | 33 |
| chat-3 | 33 |

## Envio e entrega de mensagens (§8, §12.4)
- Taxa de erro no envio: 0.00% (0/5087)
- Taxa de entrega (entregas recebidas ÷ esperadas): 100.0% (40367/40367)
- Vazão — mensagens persistidas/s: 28.58 | entregas/s: 226.81
- Mensagens por tipo de conversa: private=677, group=4410

| Métrica | n | p50 | p95 | p99 | min | max |
|---|---|---|---|---|---|---|
| Ack (ms) | 5087 | 354.3 | 2026.7 | 3026.0 | 4.3 | 3651.5 |
| Entrega (ms) | 40367 | 353.2 | 2011.3 | 2955.0 | 4.3 | 3653.4 |

Gráficos: `ack-latency-histogram.png`, `delivery-latency-histogram.png`, `messages-by-instance.png`.

### Requisições HTTP por instância (cruzamento com o log do Nginx, melhor esforço)

| Instância | Requisições |
|---|---|
| auth-1 | 1221 |
| auth-2 | 1221 |
| chat-1 | 793 |
| chat-2 | 787 |
| chat-3 | 781 |

Gráfico: `requests-by-instance-nginx.png`.

## Verificação final (contagem persistida no MongoDB, via REST)
- Conversas verificadas: 70 | divergências: 0

Nenhuma divergência: toda mensagem com ack positivo foi encontrada no histórico via REST.
