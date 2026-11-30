import { describe, it, expect, beforeEach } from 'vitest';
import { createUserService } from '../../src/services/userService.js';
import { createFakeUserRepository } from '../helpers/fakeUserRepository.js';
import { hashPassword } from '../../src/password.js';
import { ValidationError, ConflictError, AuthError, NotFoundError } from '../../src/errors.js';

describe('userService.register', () => {
  let userService;
  let userRepository;

  beforeEach(() => {
    userRepository = createFakeUserRepository();
    userService = createUserService({ userRepository });
  });

  // §12.2: "regras de cadastro (formato de username, unicidade, senha mínima)"
  it('cadastra um usuário com username e senha válidos', async () => {
    const user = await userService.register({ username: 'alice', password: 'senha-forte-123' });

    expect(user).toEqual({ id: expect.any(String), username: 'alice' });
    const stored = await userRepository.findByUsername('alice');
    expect(stored.passwordHash).not.toBe('senha-forte-123'); // nunca texto puro
  });

  it('rejeita username fora do formato', async () => {
    await expect(userService.register({ username: 'Alice!', password: 'senha-forte-123' }))
      .rejects.toThrow(ValidationError);
  });

  it('rejeita senha menor que 8 caracteres', async () => {
    await expect(userService.register({ username: 'alice', password: 'curta' }))
      .rejects.toThrow(ValidationError);
  });

  it('rejeita cadastro com username já existente (unicidade)', async () => {
    await userService.register({ username: 'alice', password: 'senha-forte-123' });

    await expect(userService.register({ username: 'alice', password: 'outra-senha-456' }))
      .rejects.toThrow(ConflictError);
  });
});

describe('userService.login', () => {
  let userService;
  let userRepository;

  beforeEach(async () => {
    userRepository = createFakeUserRepository();
    userService = createUserService({ userRepository });
    await userRepository.create({ username: 'alice', passwordHash: await hashPassword('senha-correta-123') });
  });

  // §12.2: "validação de credenciais de login (correta, senha errada, usuário inexistente)"
  it('autentica com credenciais corretas', async () => {
    const user = await userService.login({ username: 'alice', password: 'senha-correta-123' });
    expect(user).toEqual({ id: expect.any(String), username: 'alice' });
  });

  it('rejeita login com senha errada', async () => {
    await expect(userService.login({ username: 'alice', password: 'senha-errada' }))
      .rejects.toThrow(AuthError);
  });

  it('rejeita login de usuário inexistente', async () => {
    await expect(userService.login({ username: 'ghost', password: 'qualquer-coisa' }))
      .rejects.toThrow(AuthError);
  });

  it('não distingue, na mensagem de erro, usuário inexistente de senha errada', async () => {
    let wrongPasswordMessage;
    let noSuchUserMessage;

    try {
      await userService.login({ username: 'alice', password: 'senha-errada' });
    } catch (err) {
      wrongPasswordMessage = err.message;
    }

    try {
      await userService.login({ username: 'ghost', password: 'qualquer-coisa' });
    } catch (err) {
      noSuchUserMessage = err.message;
    }

    expect(wrongPasswordMessage).toBe(noSuchUserMessage);
  });
});

describe('userService.changePassword', () => {
  let userService;
  let userRepository;
  let userId;

  beforeEach(async () => {
    userRepository = createFakeUserRepository();
    userService = createUserService({ userRepository });
    const user = await userRepository.create({ username: 'alice', passwordHash: await hashPassword('senha-atual-123') });
    userId = user.id;
  });

  // §12.2: "troca de senha"
  it('troca a senha quando a senha atual está correta', async () => {
    await userService.changePassword({ id: userId, currentPassword: 'senha-atual-123', newPassword: 'senha-nova-456' });

    const loggedIn = await userService.login({ username: 'alice', password: 'senha-nova-456' });
    expect(loggedIn.id).toBe(userId);
  });

  it('a senha antiga deixa de funcionar após a troca', async () => {
    await userService.changePassword({ id: userId, currentPassword: 'senha-atual-123', newPassword: 'senha-nova-456' });

    await expect(userService.login({ username: 'alice', password: 'senha-atual-123' }))
      .rejects.toThrow(AuthError);
  });

  it('rejeita a troca quando a senha atual está errada', async () => {
    await expect(
      userService.changePassword({ id: userId, currentPassword: 'senha-errada', newPassword: 'senha-nova-456' }),
    ).rejects.toThrow(AuthError);
  });

  it('rejeita a nova senha fora do formato mínimo', async () => {
    await expect(
      userService.changePassword({ id: userId, currentPassword: 'senha-atual-123', newPassword: 'curta' }),
    ).rejects.toThrow(ValidationError);
  });

  it('rejeita a troca para um usuário inexistente', async () => {
    await expect(
      userService.changePassword({ id: 'id-inexistente', currentPassword: 'x', newPassword: 'senha-nova-456' }),
    ).rejects.toThrow(NotFoundError);
  });
});

describe('userService.getById', () => {
  it('retorna id, username e createdAt para um usuário existente', async () => {
    const userRepository = createFakeUserRepository();
    const userService = createUserService({ userRepository });
    const created = await userRepository.create({ username: 'alice', passwordHash: 'hash-qualquer' });

    const user = await userService.getById(created.id);
    expect(user).toEqual({ id: created.id, username: 'alice', createdAt: created.createdAt });
  });

  it('lança NotFoundError para um id inexistente', async () => {
    const userRepository = createFakeUserRepository();
    const userService = createUserService({ userRepository });

    await expect(userService.getById('id-inexistente')).rejects.toThrow(NotFoundError);
  });
});

describe('userService.batchByIds', () => {
  it('resolve múltiplos ids para {id, username} (uso do chat-service na criação de conversas)', async () => {
    const userRepository = createFakeUserRepository();
    const userService = createUserService({ userRepository });
    const alice = await userRepository.create({ username: 'alice', passwordHash: 'hash' });
    const bob = await userRepository.create({ username: 'bob', passwordHash: 'hash' });

    const users = await userService.batchByIds([alice.id, bob.id, 'id-inexistente']);

    expect(users).toEqual(
      expect.arrayContaining([
        { id: alice.id, username: 'alice' },
        { id: bob.id, username: 'bob' },
      ]),
    );
    expect(users).toHaveLength(2); // id inexistente é ignorado, não gera erro
  });
});
