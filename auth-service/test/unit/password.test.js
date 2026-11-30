import { describe, it, expect } from 'vitest';
import { hashPassword, verifyPassword } from '../../src/password.js';

// §12.2: "hash e verificação de senha".
describe('password', () => {
  it('gera um hash bcrypt diferente da senha em texto puro', async () => {
    const hash = await hashPassword('senha-correta-123');
    expect(hash).not.toBe('senha-correta-123');
    expect(hash).toMatch(/^\$2[aby]\$10\$/); // custo 10 (AD-04)
  });

  it('gera hashes diferentes para a mesma senha (salt aleatório)', async () => {
    const hashA = await hashPassword('mesma-senha-123');
    const hashB = await hashPassword('mesma-senha-123');
    expect(hashA).not.toBe(hashB);
  });

  it('confirma a senha correta contra o hash', async () => {
    const hash = await hashPassword('senha-correta-123');
    await expect(verifyPassword('senha-correta-123', hash)).resolves.toBe(true);
  });

  it('rejeita a senha errada contra o hash', async () => {
    const hash = await hashPassword('senha-correta-123');
    await expect(verifyPassword('senha-errada-456', hash)).resolves.toBe(false);
  });
});
