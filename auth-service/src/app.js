import express from 'express';
import { createUserService } from './services/userService.js';
import { createAuthRouter } from './routes/authRoutes.js';
import { createInternalRouter } from './routes/internalRoutes.js';

/**
 * Monta o app Express por injeção de dependências: `userRepository`
 * é passado de fora (Postgres real em server.js, fake em memória nos
 * testes — §12.1, "Vitest + Supertest para camadas HTTP isoladas").
 */
export function createApp({ userRepository, jwtSecret, jwtExpiresIn = '24h', internalToken, instanceId }) {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json());

  const userService = createUserService({ userRepository });

  app.use('/api/auth', createAuthRouter({ userService, jwtSecret, jwtExpiresIn, instanceId }));
  app.use('/internal', createInternalRouter({ userService, internalToken }));

  // Error handler central: traduz os erros de domínio (src/errors.js)
  // para o status HTTP que cada um já carrega. Qualquer erro sem
  // statusCode é tratado como falha inesperada (500) e logado.
  app.use((err, req, res, _next) => {
    const statusCode = err.statusCode ?? 500;
    if (statusCode === 500) {
      console.error(err);
    }
    res.status(statusCode).json({ error: err.message ?? 'erro interno' });
  });

  return app;
}
