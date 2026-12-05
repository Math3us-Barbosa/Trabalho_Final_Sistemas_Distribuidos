import { defineConfig, devices } from '@playwright/test';

/**
 * E2E contra o Compose completo (§12.3) — nenhum mock. O gateway é a
 * única porta exposta (§11): tudo passa por `http://localhost`.
 *
 * Dois projetos = "o mesmo fluxo ... executado também em viewport de
 * celular, para evidenciar a responsividade": cada spec roda uma vez
 * em desktop e uma vez em viewport de celular, sem duplicar código.
 */
// Modo demonstração (apresentação/gravação), desligado por padrão:
//   E2E_SLOWMO=<ms>  pausa entre cada ação do navegador (ex.: 800)
//   E2E_VIDEO=1      grava um vídeo .webm por usuário em test-results/
//                    (feito em tests/helpers.js -> newUserContext)
// Com slowMo o teste demora bem mais, então o timeout cresce junto.
const slowMo = Number(process.env.E2E_SLOWMO ?? 0);

export default defineConfig({
  testDir: './tests',
  timeout: slowMo > 0 ? 30_000 + slowMo * 200 : 30_000,
  expect: { timeout: 10_000 },
  fullyParallel: true,
  retries: 0,
  reporter: [['list']],

  use: {
    baseURL: process.env.E2E_BASE_URL ?? 'http://localhost',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    launchOptions: { slowMo },
  },

  projects: [
    {
      name: 'desktop',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } },
    },
    {
      // Device Android (Chromium) em vez de iPhone (WebKit): mesmo
      // viewport estreito para evidenciar a responsividade, sem exigir
      // o engine WebKit instalado além do Chromium.
      name: 'mobile',
      use: { ...devices['Pixel 7'] },
    },
  ],
});
