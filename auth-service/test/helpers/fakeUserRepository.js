import { randomUUID } from 'node:crypto';

/**
 * Repositório em memória com a mesma interface de
 * src/repositories/userRepository.js. Substitui o Postgres real nos
 * testes unitários (§12.1/§12.2: "dependências externas simuladas").
 */
export function createFakeUserRepository(seedUsers = []) {
  const usersById = new Map();
  const usersByUsername = new Map();

  for (const user of seedUsers) {
    usersById.set(user.id, user);
    usersByUsername.set(user.username, user);
  }

  return {
    async create({ username, passwordHash }) {
      const now = new Date();
      const user = { id: randomUUID(), username, passwordHash, createdAt: now, updatedAt: now };
      usersById.set(user.id, user);
      usersByUsername.set(user.username, user);
      return user;
    },

    async findByUsername(username) {
      return usersByUsername.get(username) ?? null;
    },

    async findById(id) {
      return usersById.get(id) ?? null;
    },

    async findByIds(ids) {
      return ids.map((id) => usersById.get(id)).filter(Boolean).map(({ id, username }) => ({ id, username }));
    },

    async search(term, limit) {
      const lowerTerm = term.toLowerCase();
      return [...usersById.values()]
        .filter((u) => u.username.toLowerCase().includes(lowerTerm))
        .sort((a, b) => a.username.localeCompare(b.username))
        .slice(0, limit)
        .map(({ id, username }) => ({ id, username }));
    },

    async updatePassword(id, passwordHash) {
      const user = usersById.get(id);
      if (!user) return;
      user.passwordHash = passwordHash;
      user.updatedAt = new Date();
    },

    // Só para montar cenários de teste diretamente, fora da API pública.
    _debugAllUsers() {
      return [...usersById.values()];
    },
  };
}
