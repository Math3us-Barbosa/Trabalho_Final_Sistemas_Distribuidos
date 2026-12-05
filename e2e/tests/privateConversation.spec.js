import { test, expect } from '@playwright/test';
import { uniqueUsername, registerAndLogin, openConversation, newUserContext } from './helpers.js';

// §12.3 — E2E (front ↔ backend): "dois contextos de navegador fazem
// cadastro e login pela UI. Um cria a conversa, envia a mensagem, e o
// outro a vê aparecer sem recarregar a página."
//
// Roda nos dois projetos de playwright.config.js (desktop e celular) —
// é isso que evidencia a responsividade (RF-06), sem duplicar o teste.
test('conversa privada: A cria, envia, B vê chegar sem recarregar a página', async ({ browser }, testInfo) => {
  const contextA = await newUserContext(browser, testInfo);
  const contextB = await newUserContext(browser, testInfo);

  const userA = uniqueUsername('e2e_priv_a');
  const userB = uniqueUsername('e2e_priv_b');

  const pageA = await registerAndLogin(contextA, userA);
  const pageB = await registerAndLogin(contextB, userB);

  // A busca B no diretório de usuários e cria a conversa (§6.4).
  await pageA.getByText('+ Conversa privada').click();
  const modalA = pageA.locator('.modal');
  await modalA.locator('.user-search input').fill(userB);
  await modalA.getByRole('button', { name: userB }).click();

  // B recebe o aviso de conversa nova via push (conversation:new),
  // sem qualquer reload desta página.
  await openConversation(pageB, userA);

  if (testInfo.project.name === 'mobile') {
    // Evidência direta de responsividade: em celular, só a conversa
    // está visível depois de abri-la — a lista ficou escondida.
    await expect(pageB.locator('.pane--list')).toBeHidden();
    await expect(pageB.locator('.pane--conversation')).toBeVisible();
  }

  const content = `mensagem e2e privada ${Date.now()}`;
  await pageA.locator('.message-composer__input').fill(content);
  await pageA.locator('.message-composer__input').press('Enter');

  // Aparece otimisticamente para quem envia...
  await expect(pageA.getByText(content)).toBeVisible();
  // ...e chega para quem recebe, via message:new — nenhum reload em nenhuma das páginas.
  await expect(pageB.getByText(content)).toBeVisible({ timeout: 10_000 });

  await contextA.close();
  await contextB.close();
});
