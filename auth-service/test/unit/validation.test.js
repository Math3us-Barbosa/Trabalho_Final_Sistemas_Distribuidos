import { describe, it, expect } from 'vitest';
import { isValidUsername, isValidPassword } from '../../src/validation.js';

// §12.2: "formato de username" e "senha mínima", a base das regras de
// cadastro testadas em userService.test.js.
describe('isValidUsername', () => {
  it('aceita usernames dentro do formato (3-30 caracteres, [a-z0-9_])', () => {
    expect(isValidUsername('bob')).toBe(true);
    expect(isValidUsername('alice_01')).toBe(true);
    expect(isValidUsername('a'.repeat(30))).toBe(true);
  });

  it('rejeita usernames curtos demais ou longos demais', () => {
    expect(isValidUsername('ab')).toBe(false);
    expect(isValidUsername('a'.repeat(31))).toBe(false);
  });

  it('rejeita caracteres fora de [a-z0-9_] (maiúsculas, espaço, acentos, símbolos)', () => {
    expect(isValidUsername('Alice')).toBe(false);
    expect(isValidUsername('ali ce')).toBe(false);
    expect(isValidUsername('ação')).toBe(false);
    expect(isValidUsername('alice!')).toBe(false);
  });

  it('rejeita valores que não são string', () => {
    expect(isValidUsername(undefined)).toBe(false);
    expect(isValidUsername(null)).toBe(false);
    expect(isValidUsername(123)).toBe(false);
  });
});

describe('isValidPassword', () => {
  it('aceita senhas com 8 caracteres ou mais', () => {
    expect(isValidPassword('12345678')).toBe(true);
    expect(isValidPassword('senha-razoavel')).toBe(true);
  });

  it('rejeita senhas com menos de 8 caracteres', () => {
    expect(isValidPassword('1234567')).toBe(false);
    expect(isValidPassword('')).toBe(false);
  });

  it('rejeita senhas acima do limite do bcrypt (72 bytes)', () => {
    expect(isValidPassword('a'.repeat(73))).toBe(false);
  });

  it('rejeita valores que não são string', () => {
    expect(isValidPassword(undefined)).toBe(false);
    expect(isValidPassword(12345678)).toBe(false);
  });
});
