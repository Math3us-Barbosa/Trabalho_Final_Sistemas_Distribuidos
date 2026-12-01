# Relatório de carga — results/ce1/2026-12-01T00-29-02-702Z

Gerado em 2026-12-01T00:32:12.805Z.

## Login
- Taxa de sucesso: 100.0% (100/100)

| Métrica | n | p50 | p95 | p99 | min | max |
|---|---|---|---|---|---|---|
| Login (ms) | 100 | 152.3 | 398.9 | 647.5 | 95.5 | 692.1 |

## Conexão WebSocket (§6.2)
- Taxa de sucesso de conexão: 100.0% (100/100)

| Métrica | n | p50 | p95 | p99 | min | max |
|---|---|---|---|---|---|---|
| Conexão (ms) | 100 | 46.1 | 64.2 | 67.4 | 23.5 | 68.6 |

### Distribuição de conexões por instância (gráfico: connections-by-instance.png)

| Instância | Conexões |
|---|---|
| chat-1 | 34 |
| chat-2 | 33 |
| chat-3 | 33 |

## Envio e entrega de mensagens (§8, §12.4)
- Taxa de erro no envio: 0.00% (0/5796)
- Taxa de entrega (entregas recebidas ÷ esperadas): 100.0% (46164/46164)
- Vazão — mensagens persistidas/s: 32.58 | entregas/s: 259.51
- Mensagens por tipo de conversa: private=750, group=5046

| Métrica | n | p50 | p95 | p99 | min | max |
|---|---|---|---|---|---|---|
| Ack (ms) | 5796 | 5.6 | 572.1 | 910.7 | 4.2 | 1426.8 |
| Entrega (ms) | 46164 | 6.2 | 576.1 | 918.6 | 4.1 | 1431.2 |

Gráficos: `ack-latency-histogram.png`, `delivery-latency-histogram.png`, `messages-by-instance.png`.

### Requisições HTTP por instância (cruzamento com o log do Nginx, melhor esforço)

| Instância | Requisições |
|---|---|
| auth-1 | 1271 |
| auth-2 | 1271 |
| chat-1 | 863 |
| chat-2 | 857 |
| chat-3 | 851 |

Gráfico: `requests-by-instance-nginx.png`.

## Verificação final (contagem persistida no MongoDB, via REST)
- Conversas verificadas: 70 | divergências: 0

Nenhuma divergência: toda mensagem com ack positivo foi encontrada no histórico via REST.
