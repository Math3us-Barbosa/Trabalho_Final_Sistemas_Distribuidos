import os from 'node:os';

const REQUIRED_VARS = ['MONGO_URL', 'JWT_SECRET', 'INTERNAL_TOKEN', 'AUTH_INTERNAL_URLS', 'REDIS_URL'];

/**
 * Configuração 12-factor do serviço (docs/architecture.md §13). Falha
 * rápido no boot se faltar algo — nunca serve requisição sem os
 * segredos ou a lista de réplicas do auth configurados.
 */
export function loadConfig(env = process.env) {
  for (const key of REQUIRED_VARS) {
    if (!env[key]) {
      throw new Error(`variável de ambiente obrigatória ausente: ${key}`);
    }
  }

  const authInternalUrls = env.AUTH_INTERNAL_URLS.split(',')
    .map((url) => url.trim())
    .filter(Boolean);

  if (authInternalUrls.length === 0) {
    throw new Error('AUTH_INTERNAL_URLS não contém nenhuma URL válida');
  }

  return {
    port: Number(env.PORT ?? 3000),
    mongoUrl: env.MONGO_URL,
    redisUrl: env.REDIS_URL,
    jwtSecret: env.JWT_SECRET,
    internalToken: env.INTERNAL_TOKEN,
    authInternalUrls,
    authInternalTimeoutMs: Number(env.AUTH_INTERNAL_TIMEOUT_MS ?? 2000),
    // Evidência de balanceamento (§4.2): por padrão, o hostname do
    // container.
    instanceId: env.INSTANCE_ID ?? os.hostname(),
  };
}
