import { randomUUID } from 'node:crypto';

function mapRow(row) {
  return {
    id: row.id,
    username: row.username,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapRowWithHash(row) {
  return { ...mapRow(row), passwordHash: row.password_hash };
}

/**
 * Repositório de usuários sobre PostgreSQL — propriedade exclusiva do
 * auth-service (§5.1, AD-05). Nenhuma regra de negócio aqui: só
 * tradução entre linhas SQL e objetos de domínio.
 */
export function createPgUserRepository(pool) {
  return {
    async create({ username, passwordHash }) {
      const id = randomUUID();
      const result = await pool.query(
        `INSERT INTO users (id, username, password_hash)
         VALUES ($1, $2, $3)
         RETURNING id, username, created_at, updated_at`,
        [id, username, passwordHash],
      );
      return mapRow(result.rows[0]);
    },

    async findByUsername(username) {
      const result = await pool.query(
        `SELECT id, username, password_hash, created_at, updated_at
         FROM users WHERE username = $1`,
        [username],
      );
      return result.rows[0] ? mapRowWithHash(result.rows[0]) : null;
    },

    async findById(id) {
      const result = await pool.query(
        `SELECT id, username, password_hash, created_at, updated_at
         FROM users WHERE id = $1`,
        [id],
      );
      return result.rows[0] ? mapRowWithHash(result.rows[0]) : null;
    },

    async findByIds(ids) {
      if (ids.length === 0) return [];
      const result = await pool.query(
        `SELECT id, username FROM users WHERE id = ANY($1::uuid[])`,
        [ids],
      );
      return result.rows.map(mapRow);
    },

    async search(term, limit) {
      const result = await pool.query(
        `SELECT id, username FROM users
         WHERE username ILIKE $1
         ORDER BY username
         LIMIT $2`,
        [`%${term}%`, limit],
      );
      return result.rows.map(mapRow);
    },

    async updatePassword(id, passwordHash) {
      await pool.query(
        `UPDATE users SET password_hash = $1, updated_at = now() WHERE id = $2`,
        [passwordHash, id],
      );
    },
  };
}
