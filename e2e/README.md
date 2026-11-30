# e2e

Testes ponta a ponta com **Playwright** contra o ambiente Compose completo —
cobrem o requisito de "comunicação do front-end com os serviços de backend" (§12.3).

- Dois contextos de navegador: cadastro e login pela UI, um cria a conversa e envia,
  o outro vê a mensagem aparecer **sem recarregar a página**.
- O mesmo fluxo repetido para um grupo de 3 usuários (1:N).
- Executado também em viewport de celular, como evidência de responsividade (RF-06).

Exige o sistema de pé (`docker compose up`); não roda contra mocks.

## Comandos

```bash
npm install
npx playwright install chromium   # uma vez; projeto "mobile" usa um device Android (Chromium)
npm test
```

`playwright.config.js` define dois projetos — `desktop` e `mobile` — e cada spec em
`tests/` roda nos dois, automaticamente, sem duplicar código.
