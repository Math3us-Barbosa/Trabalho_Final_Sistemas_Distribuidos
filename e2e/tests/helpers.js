const PASSWORD = 'senha-forte-123';

/**
 * Um contexto de navegador por usuário, com as opções do projeto
 * (desktop/mobile). Com E2E_VIDEO=1 (modo demonstração, ver
 * playwright.config.js), grava um .webm por usuário na pasta de saída
 * do teste: a opção `video` do config só cobre o contexto padrão do
 * Playwright, não contextos criados à mão como estes.
 */
export function newUserContext(browser, testInfo) {
  const options = { ...testInfo.project.use };
  if (process.env.E2E_VIDEO === '1') {
    options.recordVideo = { dir: testInfo.outputPath('videos'), size: options.viewport ?? undefined };
  }
  return browser.newContext(options);
}

/** Username único por execução — evita colisão de "409 já existe" entre runs. */
export function uniqueUsername(prefix) {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

/**
 * Cadastro e login pela UI (não via API — §12.3: "dois contextos de
 * navegador fazem cadastro e login pela UI"). Cadastro já loga
 * automaticamente (AuthContext.register encadeia o login).
 */
export async function registerAndLogin(context, username) {
  const page = await context.newPage();
  await page.goto('/');
  await page.getByText('Criar conta').click();
  await page.locator('input[type="text"]').fill(username);
  await page.locator('input[type="password"]').fill(PASSWORD);
  await page.getByRole('button', { name: 'Cadastrar' }).click();
  await page.getByText(`Olá, ${username}`).waitFor({ timeout: 10_000 });
  return page;
}

/**
 * Em viewport de celular, a lista de conversas e a conversa aberta são
 * telas separadas — abrir uma conversa exige navegar até ela. Em
 * desktop, as duas já estão visíveis o tempo todo.
 */
export async function openConversation(page, conversationLabel) {
  await page.getByText(conversationLabel).first().waitFor({ timeout: 10_000 });
  await page.getByText(conversationLabel).first().click();
}
