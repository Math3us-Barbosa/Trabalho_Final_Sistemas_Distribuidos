import os from 'node:os';

const REQUIRED_VARS = ['DATABASE_URL', 'JWT_SECRET', 'INTERNAL_TOKEN'];

/**
 * Carrega a configuração 12-factor do serviço a partir do ambiente
 * (docs/architecture.md §13). Falha rápido se um segredo obrigatório
 * estiver faltando — melhor derrubar o container no boot do que servir
 * requisições sem JWT_SECRET ou INTERNAL_TOKEN configurados.
 */
export function loadConfig(env = process.env) {
  for (const key of REQUIRED_VARS) {
    if (!env[key]) {
      throw new Error(`variável de ambiente obrigatória ausente: ${key}`);
    }
  }

  return {
    port: Number(env.PORT ?? 3000),
    databaseUrl: env.DATABASE_URL,
    jwtSecret: env.JWT_SECRET,
    jwtExpiresIn: env.JWT_EXPIRES_IN ?? '24h',
    internalToken: env.INTERNAL_TOKEN,
    // Evidência de balanceamento (§4.2): por padrão, o hostname do
    // container. INSTANCE_ID só precisa ser setado explicitamente fora
    // do Compose (ex.: dev local com múltiplos processos no mesmo host).
    instanceId: env.INSTANCE_ID ?? os.hostname(),
  };
}
