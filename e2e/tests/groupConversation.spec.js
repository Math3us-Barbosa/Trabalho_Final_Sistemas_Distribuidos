import { test, expect } from '@playwright/test';
import { uniqueUsername, registerAndLogin, openConversation } from './helpers.js';

// §12.3: "o mesmo fluxo é repetido para um grupo de 3 usuários."
// Também roda nos dois projetos (desktop e celular).
test('grupo: A cria com B e C, envia, os dois veem chegar sem recarregar a página', async ({ browser }, testInfo) => {
  const [contextA, contextB, contextC] = await Promise.all([
    browser.newContext(testInfo.project.use),
    browser.newContext(testInfo.project.use),
    browser.newContext(testInfo.project.use),
  ]);

  const userA = uniqueUsername('e2e_grp_a');
  const userB = uniqueUsername('e2e_grp_b');
  const userC = uniqueUsername('e2e_grp_c');
  const groupName = `Grupo E2E ${Date.now().toString(36)}`;

  const [pageA, pageB, pageC] = await Promise.all([
    registerAndLogin(contextA, userA),
    registerAndLogin(contextB, userB),
    registerAndLogin(contextC, userC),
  ]);

  // A cria o grupo com nome + B e C buscados no diretório (§5.2: mínimo
  // 3 membros incluindo o criador — exatamente o caso aqui).
  await pageA.getByText('+ Grupo').click();
  const modalA = pageA.locator('.modal');
  await modalA.locator('input[type="text"]').first().fill(groupName);

  const searchA = modalA.locator('.user-search input');
  await searchA.fill(userB);
  await modalA.getByRole('button', { name: userB }).click();
  await searchA.fill(userC);
  await modalA.getByRole('button', { name: userC }).click();

  await modalA.getByRole('button', { name: 'Criar grupo' }).click();

  // B e C recebem conversation:new sem reload, e entram na sala do
  // grupo em todas as instâncias (§6.4, socketsJoin) — por isso
  // conseguem receber a mensagem a seguir sem ter reaberto a página.
  await openConversation(pageB, groupName);
  await openConversation(pageC, groupName);

  if (testInfo.project.name === 'mobile') {
    await expect(pageB.locator('.pane--list')).toBeHidden();
    await expect(pageC.locator('.pane--list')).toBeHidden();
  }

  const content = `mensagem e2e grupo ${Date.now()}`;
  await pageA.locator('.message-composer__input').fill(content);
  await pageA.locator('.message-composer__input').press('Enter');

  await expect(pageA.getByText(content)).toBeVisible();
  await expect(pageB.getByText(content)).toBeVisible({ timeout: 10_000 });
  await expect(pageC.getByText(content)).toBeVisible({ timeout: 10_000 });

  // Mensagem de grupo mostra o nome de quem enviou para os demais (§7.1/MessageList).
  await expect(pageB.getByText(userA)).toBeVisible();
  await expect(pageC.getByText(userA)).toBeVisible();

  await Promise.all([contextA.close(), contextB.close(), contextC.close()]);
});
