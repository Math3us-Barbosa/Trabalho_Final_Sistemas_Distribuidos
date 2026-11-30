# docs

| Arquivo | O que é |
|---|---|
| [`enunciado.md`](enunciado.md) | Transcrição fiel do enunciado oficial (2026/1), com as observações do grupo separadas no final. É a origem dos requisitos. |
| [`architecture.md`](architecture.md) | Especificação arquitetural v2, aprovada para implementação. **Fonte da verdade do projeto.** |

`architecture.md` contém as decisões arquiteturais (AD-01 a AD-12), o modelo de dados (§5),
os fluxos (§6), o **contrato de APIs e eventos (§7.1)**, a estratégia de testes (§12),
a matriz de falhas (§10.1) e a rastreabilidade requisito → solução (§15).

Divergência entre código e documento é bug de um dos dois: resolva atualizando o documento
na mesma mudança, nunca deixando os dois fora de sincronia. Ver `CLAUDE.md` na raiz.
