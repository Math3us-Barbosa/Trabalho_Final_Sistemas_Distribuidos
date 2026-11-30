import bcrypt from 'bcrypt';

// Pacote nativo `bcrypt` (não `bcryptjs`): o hash roda no thread pool do
// libuv, então não bloqueia o event loop durante o login em massa do
// teste de carga (AD-04, §13).
const BCRYPT_COST = 10;

export async function hashPassword(plainPassword) {
  return bcrypt.hash(plainPassword, BCRYPT_COST);
}

export async function verifyPassword(plainPassword, passwordHash) {
  return bcrypt.compare(plainPassword, passwordHash);
}
