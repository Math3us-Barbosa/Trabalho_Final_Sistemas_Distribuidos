import { defineConfig } from 'vitest/config';

// Só os unitários (§12.1): rápidos, sem infraestrutura externa. Os
// testes de integração (§12.3) ficam de fora daqui — ver
// vitest.integration.config.js e `npm run test:integration`.
export default defineConfig({
  test: {
    include: ['test/unit/**/*.test.js'],
  },
});
