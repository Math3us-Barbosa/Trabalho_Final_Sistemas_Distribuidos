import { describe, it, expect } from 'vitest';
import { isValidGroupName, isValidMessageContent, buildPairKey, isValidLimit } from '../../src/validation.js';

describe('isValidGroupName', () => {
  it('aceita nomes entre 1 e 50 caracteres', () => {
    expect(isValidGroupName('a')).toBe(true);
    expect(isValidGroupName('Time de Projeto')).toBe(true);
    expect(isValidGroupName('a'.repeat(50))).toBe(true);
  });

  it('rejeita nome vazio, só espaços, ou maior que 50 caracteres', () => {
    expect(isValidGroupName('')).toBe(false);
    expect(isValidGroupName('   ')).toBe(false);
    expect(isValidGroupName('a'.repeat(51))).toBe(false);
  });

  it('rejeita valores que não são string', () => {
    expect(isValidGroupName(undefined)).toBe(false);
    expect(isValidGroupName(null)).toBe(false);
  });
});

describe('isValidMessageContent', () => {
  it('aceita conteúdo entre 1 e 2000 caracteres', () => {
    expect(isValidMessageContent('oi')).toBe(true);
    expect(isValidMessageContent('a'.repeat(2000))).toBe(true);
  });

  it('rejeita conteúdo vazio ou maior que 2000 caracteres', () => {
    expect(isValidMessageContent('')).toBe(false);
    expect(isValidMessageContent('a'.repeat(2001))).toBe(false);
  });
});

describe('buildPairKey', () => {
  it('é canônico: a ordem dos argumentos não altera o resultado', () => {
    expect(buildPairKey('user-b', 'user-a')).toBe(buildPairKey('user-a', 'user-b'));
  });

  it('ordena os dois userIds lexicograficamente, separados por ":"', () => {
    expect(buildPairKey('zzz', 'aaa')).toBe('aaa:zzz');
  });
});

describe('isValidLimit', () => {
  it('aceita inteiros entre 1 e 100', () => {
    expect(isValidLimit(1)).toBe(true);
    expect(isValidLimit(50)).toBe(true);
    expect(isValidLimit(100)).toBe(true);
  });

  it('rejeita 0, negativos, acima de 100 e não inteiros', () => {
    expect(isValidLimit(0)).toBe(false);
    expect(isValidLimit(-5)).toBe(false);
    expect(isValidLimit(101)).toBe(false);
    expect(isValidLimit(1.5)).toBe(false);
  });
});
