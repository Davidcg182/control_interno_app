import { expect, type Page, test } from '@playwright/test';

// Every user of the development realm shares the password of the local .env.
const password = process.env.KEYCLOAK_AUDITOR_PASSWORD;

async function signIn(page: Page, username: string, path: string) {
  if (!password) throw new Error('Set KEYCLOAK_AUDITOR_PASSWORD in .env');
  await page.goto(path);
  await page.getByRole('link', { name: 'Iniciar sesión' }).click();
  await page.locator('#username').fill(username);
  await page.locator('#password').fill(password);
  await page.locator('#kc-login').click();
}

const moduleNav = (page: Page) => page.getByRole('navigation', { name: 'Módulos' });

test('the head of control invites a person and revokes the invitation', async ({ page }) => {
  // A new address each run: an email can only be registered once in the platform.
  const email = `e2e-${String(Date.now())}@control-interno.test`;
  const name = `Invitada ${String(Date.now())}`;
  const row = page.getByRole('row').filter({ hasText: email });

  await test.step('sign in and see the team', async () => {
    await signIn(page, 'jefe', '/team');
    await expect(page.getByRole('heading', { name: 'Equipo' })).toBeVisible();
    await expect(page.getByText('Utiliza un correo oficial')).toBeVisible();
  });

  await test.step('invite', async () => {
    await page.getByLabel('Nombre').fill(name);
    await page.getByLabel('Correo').fill(email);
    await page.getByLabel('Rol', { exact: true }).selectOption('Auxiliar');
    await page.getByRole('button', { name: 'Invitar' }).click();

    await expect(row).toContainText('Invitación pendiente');
    await expect(row).toContainText('Auxiliar');
  });

  await test.step('revoke', async () => {
    await row.getByRole('button', { name: 'Anular invitación' }).click();

    await expect(row).toHaveCount(0);
  });
});

test('an auditor shares an audit with an assistant, who only reads it', async ({ browser }) => {
  const title = `Compartida e2e ${String(Date.now())}`;
  const auditor = await (await browser.newContext()).newPage();
  const assistant = await (await browser.newContext()).newPage();

  await test.step('the auditor creates an audit and adds the assistant', async () => {
    await signIn(auditor, 'auditor', '/audits/new');
    await expect(moduleNav(auditor).getByRole('link')).toHaveText(['Auditorías']);
    await auditor.getByLabel('Título').fill(title);
    await auditor.getByRole('button', { name: 'Crear auditoría' }).click();
    await auditor.getByLabel('Agregar participante').selectOption('Auxiliar de desarrollo');
    await auditor.getByRole('button', { name: 'Agregar' }).click();

    await expect(
      auditor.getByRole('button', { name: 'Quitar a Auxiliar de desarrollo' }),
    ).toBeVisible();
  });

  await test.step('the assistant finds it and cannot share it', async () => {
    await signIn(assistant, 'auxiliar', '/audits');
    await assistant.getByRole('link', { name: new RegExp(title) }).click();

    await expect(assistant.getByRole('definition').filter({ hasText: 'Auxiliar' })).toBeVisible();
    await expect(assistant.getByRole('list', { name: 'Participantes' })).toBeVisible();
    await expect(assistant.getByLabel('Agregar participante')).toHaveCount(0);
  });
});

test('a person nobody invited is told their account is not registered', async ({ page }) => {
  await signIn(page, 'nuevo', '/home');

  await expect(page.getByText('Tu cuenta no está registrada en ninguna entidad.')).toBeVisible();

  // The refused account is not remembered: the next attempt asks for the credentials again.
  await page.getByRole('link', { name: 'Iniciar sesión' }).click();
  await expect(page.locator('#username')).toBeEditable();
});
