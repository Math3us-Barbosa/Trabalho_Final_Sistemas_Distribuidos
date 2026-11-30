import { hashPassword, verifyPassword } from '../password.js';
import { isValidUsername, isValidPassword } from '../validation.js';
import { ValidationError, ConflictError, AuthError, NotFoundError } from '../errors.js';

/**
 * Lógica de negócio do ciclo de vida do usuário (§4.1), isolada de
 * Express e de Postgres: recebe o repositório por injeção para que os
 * testes unitários usem um fake em memória em vez de um banco real
 * (§12.2 — "dependências externas simuladas").
 */
export function createUserService({ userRepository }) {
  async function register({ username, password }) {
    if (!isValidUsername(username)) {
      throw new ValidationError('username inválido: 3-30 caracteres [a-z0-9_]');
    }
    if (!isValidPassword(password)) {
      throw new ValidationError('senha inválida: mínimo de 8 caracteres');
    }

    const existing = await userRepository.findByUsername(username);
    if (existing) {
      throw new ConflictError('username já está em uso');
    }

    const passwordHash = await hashPassword(password);
    const user = await userRepository.create({ username, passwordHash });
    return { id: user.id, username: user.username };
  }

  async function login({ username, password }) {
    const user = await userRepository.findByUsername(username);
    if (!user) {
      // Mensagem genérica deliberada: não revelar se o problema foi o
      // username ou a senha (evita enumeração de usuários via login).
      throw new AuthError('credenciais inválidas');
    }

    const passwordMatches = await verifyPassword(password, user.passwordHash);
    if (!passwordMatches) {
      throw new AuthError('credenciais inválidas');
    }

    return { id: user.id, username: user.username };
  }

  async function getById(id) {
    const user = await userRepository.findById(id);
    if (!user) {
      throw new NotFoundError('usuário não encontrado');
    }
    return { id: user.id, username: user.username, createdAt: user.createdAt };
  }

  async function changePassword({ id, currentPassword, newPassword }) {
    const user = await userRepository.findById(id);
    if (!user) {
      throw new NotFoundError('usuário não encontrado');
    }

    const currentMatches = await verifyPassword(currentPassword, user.passwordHash);
    if (!currentMatches) {
      throw new AuthError('senha atual incorreta');
    }

    if (!isValidPassword(newPassword)) {
      throw new ValidationError('senha inválida: mínimo de 8 caracteres');
    }

    const newPasswordHash = await hashPassword(newPassword);
    await userRepository.updatePassword(id, newPasswordHash);
  }

  async function search(term, limit) {
    return userRepository.search(term ?? '', limit);
  }

  async function batchByIds(ids) {
    return userRepository.findByIds(ids);
  }

  return { register, login, getById, changePassword, search, batchByIds };
}
