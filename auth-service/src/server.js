import pg from 'pg';
import { loadConfig } from './config.js';
import { ensureSchema } from './db.js';
import { createPgUserRepository } from './repositories/userRepository.js';
import { createApp } from './app.js';

const config = loadConfig();

const pool = new pg.Pool({ connectionString: config.databaseUrl });
await ensureSchema(pool);

const userRepository = createPgUserRepository(pool);

const app = createApp({
  userRepository,
  jwtSecret: config.jwtSecret,
  jwtExpiresIn: config.jwtExpiresIn,
  internalToken: config.internalToken,
  instanceId: config.instanceId,
});

app.listen(config.port, () => {
  console.log(`auth-service (${config.instanceId}) escutando na porta ${config.port}`);
});

async function shutdown(signal) {
  console.log(`${signal} recebido, encerrando auth-service (${config.instanceId})...`);
  await pool.end();
  process.exit(0);
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
