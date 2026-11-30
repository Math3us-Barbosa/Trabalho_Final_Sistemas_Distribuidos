// Schema da tabela `users` (§5.1). O id é gerado pela aplicação
// (crypto.randomUUID em userRepository.js), não pelo banco — evita
// depender de pgcrypto/uuid-ossp no Postgres.
const SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS users (
    id UUID PRIMARY KEY,
    username VARCHAR(30) UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
  );
`;

// Chave arbitrária fixa do advisory lock de schema do auth-service.
const SCHEMA_LOCK_KEY = 727001;

/**
 * `CREATE TABLE IF NOT EXISTS` não é atômico sob concorrência: com
 * 2 réplicas subindo ao mesmo tempo contra o mesmo Postgres (AD-02),
 * as duas podem decidir "a tabela não existe" e colidir na criação.
 * Um advisory lock serializa a criação do schema entre réplicas —
 * a segunda espera a primeira terminar e então só confirma que a
 * tabela já existe.
 */
export async function ensureSchema(pool) {
  const client = await pool.connect();
  try {
    await client.query('SELECT pg_advisory_lock($1)', [SCHEMA_LOCK_KEY]);
    await client.query(SCHEMA_SQL);
  } finally {
    await client.query('SELECT pg_advisory_unlock($1)', [SCHEMA_LOCK_KEY]);
    client.release();
  }
}
