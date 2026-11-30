import { describe, it, expect, vi } from 'vitest';
import { createAuthInternalClient } from '../../src/services/authInternalClient.js';
import { UpstreamUnavailableError } from '../../src/errors.js';

const BASE_URLS = ['http://auth-1:3000', 'http://auth-2:3000'];
const IDENTITY_SHUFFLE = (xs) => xs; // ordem determinística nos testes; produção usa aleatória

function jsonResponse(body, ok = true, status = 200) {
  return { ok, status, json: async () => body };
}

// §12.2: "failover do cliente interno do auth".
describe('authInternalClient.batchUsers — failover entre réplicas', () => {
  it('usa a primeira réplica quando ela responde com sucesso', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(jsonResponse([{ id: 'u1', username: 'alice' }]));
    const client = createAuthInternalClient({
      baseUrls: BASE_URLS,
      internalToken: 'token',
      fetchImpl,
      shuffle: IDENTITY_SHUFFLE,
    });

    const result = await client.batchUsers(['u1']);

    expect(result).toEqual([{ id: 'u1', username: 'alice' }]);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(fetchImpl).toHaveBeenCalledWith(`${BASE_URLS[0]}/internal/users/batch`, expect.any(Object));
  });

  it('faz failover para a segunda réplica quando a primeira recusa a conexão', async () => {
    const fetchImpl = vi
      .fn()
      .mockRejectedValueOnce(new Error('ECONNREFUSED'))
      .mockResolvedValueOnce(jsonResponse([{ id: 'u1', username: 'alice' }]));

    const client = createAuthInternalClient({
      baseUrls: BASE_URLS,
      internalToken: 'token',
      fetchImpl,
      shuffle: IDENTITY_SHUFFLE,
    });

    const result = await client.batchUsers(['u1']);

    expect(result).toEqual([{ id: 'u1', username: 'alice' }]);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(fetchImpl).toHaveBeenNthCalledWith(1, `${BASE_URLS[0]}/internal/users/batch`, expect.any(Object));
    expect(fetchImpl).toHaveBeenNthCalledWith(2, `${BASE_URLS[1]}/internal/users/batch`, expect.any(Object));
  });

  it('faz failover quando a primeira réplica responde com status de erro (não-2xx)', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ error: 'internal error' }, false, 500))
      .mockResolvedValueOnce(jsonResponse([{ id: 'u1', username: 'alice' }]));

    const client = createAuthInternalClient({
      baseUrls: BASE_URLS,
      internalToken: 'token',
      fetchImpl,
      shuffle: IDENTITY_SHUFFLE,
    });

    const result = await client.batchUsers(['u1']);
    expect(result).toEqual([{ id: 'u1', username: 'alice' }]);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('faz failover quando a primeira réplica excede o timeout (2s)', async () => {
    // fetch real aborta a requisição via AbortSignal quando o timeout dispara;
    // esta fake respeita o mesmo contrato (rejeita quando o signal aborta).
    const hangingThenAbort = (url, options) =>
      new Promise((resolve, reject) => {
        options.signal.addEventListener('abort', () => reject(new Error('aborted (timeout)')));
      });

    const fetchImpl = vi
      .fn()
      .mockImplementationOnce(hangingThenAbort)
      .mockResolvedValueOnce(jsonResponse([{ id: 'u1', username: 'alice' }]));

    const client = createAuthInternalClient({
      baseUrls: BASE_URLS,
      internalToken: 'token',
      timeoutMs: 20, // rápido, para o teste não esperar 2s reais
      fetchImpl,
      shuffle: IDENTITY_SHUFFLE,
    });

    const result = await client.batchUsers(['u1']);

    expect(result).toEqual([{ id: 'u1', username: 'alice' }]);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('lança UpstreamUnavailableError quando nenhuma réplica responde', async () => {
    const fetchImpl = vi.fn().mockRejectedValue(new Error('ECONNREFUSED'));
    const client = createAuthInternalClient({
      baseUrls: BASE_URLS,
      internalToken: 'token',
      fetchImpl,
      shuffle: IDENTITY_SHUFFLE,
    });

    await expect(client.batchUsers(['u1'])).rejects.toThrow(UpstreamUnavailableError);
    expect(fetchImpl).toHaveBeenCalledTimes(BASE_URLS.length);
  });

  it('envia o X-Internal-Token e os ids no corpo da requisição', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(jsonResponse([]));
    const client = createAuthInternalClient({
      baseUrls: BASE_URLS,
      internalToken: 'segredo-interno',
      fetchImpl,
      shuffle: IDENTITY_SHUFFLE,
    });

    await client.batchUsers(['u1', 'u2']);

    const [, options] = fetchImpl.mock.calls[0];
    expect(options.method).toBe('POST');
    expect(options.headers['X-Internal-Token']).toBe('segredo-interno');
    expect(JSON.parse(options.body)).toEqual({ ids: ['u1', 'u2'] });
  });

  it('não faz nenhuma chamada HTTP quando a lista de ids está vazia', async () => {
    const fetchImpl = vi.fn();
    const client = createAuthInternalClient({ baseUrls: BASE_URLS, internalToken: 'token', fetchImpl });

    const result = await client.batchUsers([]);

    expect(result).toEqual([]);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
