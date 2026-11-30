import { describe, it, expect } from 'vitest';
import jwt from 'jsonwebtoken';
import { signToken, verifyToken } from '../../src/jwt.js';

const SECRET = 'segredo-de-teste';

// §12.2: "emissão e validação de JWT (assinatura, expiração, token adulterado)".
describe('jwt', () => {
  it('emite um token HS256 com sub = userId e username no payload', () => {
    const token = signToken({ id: 'user-1', username: 'alice' }, { secret: SECRET, expiresIn: '24h' });
    const decoded = jwt.decode(token, { complete: true });

    expect(decoded.header.alg).toBe('HS256');
    expect(decoded.payload.sub).toBe('user-1');
    expect(decoded.payload.username).toBe('alice');
    expect(decoded.payload.exp).toBeGreaterThan(decoded.payload.iat);
  });

  it('verifica e decodifica um token válido assinado com o mesmo segredo', () => {
    const token = signToken({ id: 'user-1', username: 'alice' }, { secret: SECRET, expiresIn: '24h' });
    const decoded = verifyToken(token, SECRET);

    expect(decoded.sub).toBe('user-1');
    expect(decoded.username).toBe('alice');
  });

  it('rejeita um token assinado com um segredo diferente', () => {
    const token = signToken({ id: 'user-1', username: 'alice' }, { secret: 'outro-segredo', expiresIn: '24h' });
    expect(() => verifyToken(token, SECRET)).toThrow();
  });

  it('rejeita um token expirado', () => {
    // expiresIn negativo: exp já no passado relativo ao iat, sem precisar
    // de temporizador real no teste.
    const token = signToken({ id: 'user-1', username: 'alice' }, { secret: SECRET, expiresIn: '-10s' });
    expect(() => verifyToken(token, SECRET)).toThrow(/expired/i);
  });

  it('rejeita um token adulterado (payload alterado após a assinatura)', () => {
    const token = signToken({ id: 'user-1', username: 'alice' }, { secret: SECRET, expiresIn: '24h' });
    const [header, payload, signature] = token.split('.');

    const tamperedPayload = Buffer.from(
      JSON.stringify({ ...JSON.parse(Buffer.from(payload, 'base64url').toString()), username: 'mallory' }),
    ).toString('base64url');

    const tamperedToken = `${header}.${tamperedPayload}.${signature}`;
    expect(() => verifyToken(tamperedToken, SECRET)).toThrow();
  });

  it('rejeita um token assinado com algoritmo diferente de HS256 (alg=none)', () => {
    // Ataque clássico contra bibliotecas de JWT mal configuradas: forjar
    // um token com alg "none" e sem assinatura. verifyToken fixa
    // algorithms: ['HS256'], então deve recusar.
    const forgedHeader = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
    const forgedPayload = Buffer.from(JSON.stringify({ sub: 'user-1', username: 'alice' })).toString('base64url');
    const forgedToken = `${forgedHeader}.${forgedPayload}.`;

    expect(() => verifyToken(forgedToken, SECRET)).toThrow();
  });
});
