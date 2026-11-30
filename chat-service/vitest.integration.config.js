import { defineConfig } from 'vitest/config';

// Testes de integração (§12.3): precisam do `docker compose` completo
// de pé (gateway, auth-1/2, chat-1..3, Mongo rs0, Redis). Rodam "sob
// demanda" (§12.5), nunca junto do `npm test`. `fileParallelism: false`
// porque um arquivo derruba/religa auth-1 via `docker compose`
// (teste de failover) — duas suítes fazendo isso ao mesmo tempo
// derrubariam uma a outra.
export default defineConfig({
  test: {
    include: ['test/integration/**/*.test.js'],
    testTimeout: 30_000,
    hookTimeout: 60_000,
    fileParallelism: false,
  },
});
