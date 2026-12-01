# Relatório de carga — results/ce1/2026-12-01T00-19-11-772Z

Gerado em 2026-12-01T01:21:25.997Z.

## Login
- Taxa de sucesso: 100.0% (100/100)

| Métrica | n | p50 | p95 | p99 | min | max |
|---|---|---|---|---|---|---|
| Login (ms) | 100 | 150.5 | 359.1 | 639.0 | 90.1 | 685.9 |

## Conexão WebSocket (§6.2)
- Taxa de sucesso de conexão: 100.0% (100/100)

| Métrica | n | p50 | p95 | p99 | min | max |
|---|---|---|---|---|---|---|
| Conexão (ms) | 100 | 55.1 | 104.0 | 114.1 | 23.3 | 116.2 |

### Distribuição de conexões por instância (gráfico: connections-by-instance.png)

| Instância | Conexões |
|---|---|
| chat-1 | 34 |
| chat-2 | 33 |
| chat-3 | 33 |

## Envio e entrega de mensagens (§8, §12.4)
- Taxa de erro no envio: 0.00% (0/5838)
- Taxa de entrega (entregas recebidas ÷ esperadas): 100.0% (46318/46318)
- Vazão — mensagens persistidas/s: 32.81 | entregas/s: 260.31
- Mensagens por tipo de conversa: group=5060, private=778

| Métrica | n | p50 | p95 | p99 | min | max |
|---|---|---|---|---|---|---|
| Ack (ms) | 5838 | 5.8 | 408.6 | 698.3 | 4.3 | 1402.5 |
| Entrega (ms) | 46318 | 6.4 | 410.8 | 695.7 | 4.2 | 1404.2 |

Gráficos: `ack-latency-histogram.png`, `delivery-latency-histogram.png`, `messages-by-instance.png`.

### Requisições HTTP por instância (cruzamento com o log do Nginx, melhor esforço)

| Instância | Requisições |
|---|---|
| auth-1 | 1737 |
| auth-2 | 1906 |
| chat-1 | 1286 |
| chat-2 | 1247 |
| chat-3 | 1273 |

Gráfico: `requests-by-instance-nginx.png`.

## Verificação final (contagem persistida no MongoDB, via REST)
- Conversas verificadas: 70 | divergências: 0

Nenhuma divergência: toda mensagem com ack positivo foi encontrada no histórico via REST.
