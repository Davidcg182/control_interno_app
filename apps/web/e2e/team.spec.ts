import { expect, test } from '@playwright/test';
import { activate, emailTo, moduleNav, signIn, signInActivated } from './support';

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
    await expect(row).toContainText('Correo enviado');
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

test('an invited person creates the password with the emailed link and gets in', async ({
  browser,
  request,
}) => {
  const email = `e2e-alta-${String(Date.now())}@control-interno.test`;
  const name = `Invitada ${String(Date.now())}`;
  const head = await (await browser.newContext()).newPage();
  const invitee = await (await browser.newContext()).newPage();

  await test.step('the head of control invites her', async () => {
    await signIn(head, 'jefe', '/team');
    await head.getByLabel('Nombre').fill(name);
    await head.getByLabel('Correo').fill(email);
    await head.getByLabel('Rol', { exact: true }).selectOption('Auxiliar');
    await head.getByRole('button', { name: 'Invitar' }).click();

    await expect(head.getByRole('row').filter({ hasText: email })).toContainText('Correo enviado');
  });

  await test.step('the email says where to go and that another one brings the link', async () => {
    const text = await emailTo(request, email, /^Invitación a /);

    expect(text).toContain('http://localhost:5173');
    expect(text).toContain('Auxiliar');
    expect(text).toContain('otro correo con un enlace para crear tu contraseña');
    expect(text).not.toContain(name);
  });

  await test.step('she creates her password, signs in and gets in', async () => {
    await activate(invitee, request, email);
    await signInActivated(invitee, email);

    await expect(invitee.getByText(name)).toBeVisible();
    await expect(moduleNav(invitee).getByRole('link')).toHaveText(['Auditorías']);
  });

  await test.step('the team shows her as active', async () => {
    await head.reload();

    await expect(head.getByRole('row').filter({ hasText: email })).toContainText('Activo');
  });
});

test('nobody can create an account on their own', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('link', { name: 'Iniciar sesión' }).click();

  await expect(page.locator('#username')).toBeEditable();
  await expect(page.getByRole('link', { name: 'Register' })).toHaveCount(0);
});

test('signing in again asks for the password even while the provider session lives', async ({
  page,
  context,
}) => {
  await signIn(page, 'jefe', '/home');
  await expect(moduleNav(page)).toBeVisible();

  // The app session ends (expired or revoked) while Keycloak still remembers the person.
  await context.clearCookies({ name: '__Host-session' });
  await page.goto('/');
  await page.getByRole('link', { name: 'Iniciar sesión' }).click();

  await expect(page.locator('#password')).toBeVisible();
});
