#!/usr/bin/env node
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { parseArgs } from './cli.js';
import { createHttpClient } from './httpClient.js';
import { mapWithConcurrency } from './concurrency.js';
import { buildGroupPlan, buildPrivatePairs } from './scenario.js';

/**
 * Cria o cenário via API pública (§4.4, AD-12): usuários, grupos
 * (regra de pertencimento da §12.4) e conversas privadas. Grava um
 * JSON que `run.js` consome — seed e run são etapas separadas de
 * propósito, para poder reexecutar o regime sem recriar tudo.
 */
const DEFAULTS = {
  targetUrl: process.env.TARGET_URL ?? 'http://localhost',
  users: 100,
  groupSize: 10,
  privateCount: 50,
  password: process.env.LOADTEST_PASSWORD ?? 'senha-forte-123',
  concurrency: 20,
  out: 'results/seed.json',
};

async function registerOrLogin(http, username, password) {
  const registerRes = await http.register(username, password);
  if (!registerRes.ok && registerRes.status !== 409) {
    throw new Error(`register ${username} falhou: HTTP ${registerRes.status} ${JSON.stringify(registerRes.body)}`);
  }
  // 409 = já existe de uma seed anterior; segue para o login (idempotente).

  const loginRes = await http.login(username, password);
  if (!loginRes.ok) {
    throw new Error(`login ${username} falhou: HTTP ${loginRes.status} ${JSON.stringify(loginRes.body)}`);
  }
  return { id: loginRes.body.user.id, username, token: loginRes.body.token };
}

async function main() {
  const config = parseArgs(process.argv.slice(2), DEFAULTS);
  console.log(`[seed] alvo: ${config.targetUrl} | usuários: ${config.users} | groupSize: ${config.groupSize} | privateCount: ${config.privateCount}`);

  const http = createHttpClient(config.targetUrl);

  // §12.4 nomeia os usuários do cenário "lt-001"..."lt-100", mas a
  // regra de formato de username já implementada (§5.1, auth-service)
  // só aceita [a-z0-9_] — hífen não passa a validação. Mesma convenção,
  // com "_" em vez de "-".
  const usernames = Array.from({ length: config.users }, (_, i) => `lt_${String(i + 1).padStart(3, '0')}`);
  console.log(`[seed] cadastrando/logando ${usernames.length} usuários (concorrência ${config.concurrency})...`);
  const users = await mapWithConcurrency(usernames, config.concurrency, (username) =>
    registerOrLogin(http, username, config.password),
  );
  console.log(`[seed] ${users.length} usuários prontos.`);

  const groupPlan = buildGroupPlan(users, config.groupSize);
  console.log(`[seed] criando ${groupPlan.length} grupos...`);
  const groups = await mapWithConcurrency(groupPlan, config.concurrency, async (plan) => {
    const [creator, ...others] = plan.members;
    const res = await http.createGroupConversation(creator.token, plan.name, others.map((u) => u.id));
    if (!res.ok) {
      throw new Error(`criação do grupo "${plan.name}" falhou: HTTP ${res.status} ${JSON.stringify(res.body)}`);
    }
    return {
      id: res.body.conversation.id,
      name: plan.name,
      memberUserIds: plan.members.map((u) => u.id),
    };
  });
  console.log(`[seed] ${groups.length} grupos criados.`);

  const pairs = buildPrivatePairs(users, config.privateCount);
  console.log(`[seed] criando ${pairs.length} conversas privadas...`);
  const privateConversations = await mapWithConcurrency(pairs, config.concurrency, async ({ userA, userB }) => {
    const res = await http.createPrivateConversation(userA.token, userB.id);
    if (!res.ok) {
      throw new Error(`conversa privada ${userA.username}<->${userB.username} falhou: HTTP ${res.status} ${JSON.stringify(res.body)}`);
    }
    return { id: res.body.conversation.id, userAId: userA.id, userBId: userB.id };
  });
  console.log(`[seed] ${privateConversations.length} conversas privadas criadas.`);

  const output = {
    createdAt: new Date().toISOString(),
    targetUrl: config.targetUrl,
    password: config.password,
    users: users.map((u) => ({ id: u.id, username: u.username, token: u.token })),
    groups,
    privateConversations,
  };

  mkdirSync(dirname(config.out), { recursive: true });
  writeFileSync(config.out, JSON.stringify(output, null, 2));
  console.log(`[seed] gravado em ${config.out}`);
}

main().catch((err) => {
  console.error('[seed] FALHOU:', err.message);
  process.exit(1);
});
