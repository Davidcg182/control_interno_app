import { expect, test } from '@playwright/test';
import { activate, emailTo, moduleNav, signIn, signInActivated } from './support';

test('the operator invites an entity with its first head and revokes the invitation', async ({
  page,
  request,
}) => {
  // New each run: an email can only be registered once in the platform.
  const stamp = String(Date.now());
  const entityName = `Alcaldía e2e ${stamp}`;
  const email = `e2e-jefe-${stamp}@control-interno.test`;
  const entity = page.getByRole('region', { name: entityName });

  await test.step('sign in with a password and see the two modules of the operator', async () => {
    await signIn(page, 'operador', '/entities');
    await expect(page.getByRole('heading', { name: 'Entidades' })).toBeVisible();
    await expect(moduleNav(page).getByRole('link')).toHaveText(['Entidades', 'Normas']);
    await expect(page.getByRole('region', { name: 'Plataforma' })).toHaveCount(0);
  });

  await test.step('invite the entity', async () => {
    await page.getByLabel('Nombre de la entidad').fill(entityName);
    await page.getByLabel('Nombre del Jefe de Control').fill('Jefa e2e');
    await page.getByLabel('Correo del Jefe de Control').fill(email);
    await page.getByRole('button', { name: 'Invitar entidad' }).click();

    await expect(entity).toContainText('Invitación pendiente');
    await expect(entity).toContainText('Correo enviado');
  });

  await test.step('the head receives the email', async () => {
    const text = await emailTo(request, email, /^Invitación a /);

    expect(text).toContain(entityName);
    expect(text).toContain('Jefe de Control');
  });

  await test.step('revoke', async () => {
    await entity.getByRole('button', { name: 'Anular la invitación de Jefa e2e' }).click();

    await expect(entity).toContainText('Sin jefes de control.');
  });

  // Read only: the corpus is immutable, so a test norm would stay in the database forever.
  await test.step('open the national norms', async () => {
    await moduleNav(page).getByRole('link', { name: 'Normas' }).click();

    await expect(page.getByRole('heading', { name: 'Normas', level: 1 })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Solicitudes pendientes' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Por revisar' })).toBeVisible();
    await expect(page.getByRole('form', { name: 'Registrar norma' })).toBeVisible();
  });
});

test('a head of control asks for a norm, cancels it and opens its forms, without the screens of the operator', async ({
  page,
}) => {
  await signIn(page, 'jefe', '/entities');

  await expect(page.getByText('Sin acceso')).toBeVisible();
  await expect(moduleNav(page).getByRole('link')).toHaveText([
    'Auditorías',
    'Equipo',
    'Formatos',
    'Normas',
  ]);

  await moduleNav(page).getByRole('link', { name: 'Normas' }).click();

  await expect(page.getByRole('heading', { name: 'Normas', level: 1 })).toBeVisible();
  await expect(page.getByRole('form', { name: 'Registrar norma' })).toHaveCount(0);

  // Read only, like the forms below: what is registered stays in the database forever.
  await expect(page.getByRole('heading', { name: 'Documentos de tu entidad' })).toBeVisible();
  await expect(page.getByRole('form', { name: 'Registrar un documento' })).toBeVisible();

  const norm = `Ley e2e ${String(Date.now())}`;
  const request = page.getByRole('listitem', { name: norm });
  const form = page.getByRole('form', { name: 'Solicitar un cambio' });
  await form.getByLabel('Nombre de la norma').fill(norm);
  await form.getByLabel('Motivo').fill('Prueba de extremo a extremo');
  await form.getByRole('button', { name: 'Enviar solicitud' }).click();
  await expect(request).toContainText('Pendiente');

  await request.getByRole('button', { name: 'Anular' }).click();
  await expect(request).toContainText('Anulada');

  await moduleNav(page).getByRole('link', { name: 'Formatos' }).click();
  await expect(page.getByRole('heading', { name: 'Formatos', level: 1 })).toBeVisible();
  await expect(page.getByRole('form', { name: 'Subir un formato' })).toBeVisible();
});

test('deactivating an entity puts its head out, and reactivating it lets them in again', async ({
  page,
  browser,
  request,
}) => {
  const stamp = String(Date.now());
  const entityName = `Alcaldía baja e2e ${stamp}`;
  const email = `e2e-baja-${stamp}@control-interno.test`;
  const entity = page.getByRole('region', { name: entityName });
  const headPage = await (await browser.newContext()).newPage();

  await test.step('invite the entity, whose head activates the account and signs in', async () => {
    await signIn(page, 'operador', '/entities');
    await page.getByLabel('Nombre de la entidad').fill(entityName);
    await page.getByLabel('Nombre del Jefe de Control').fill('Jefa e2e');
    await page.getByLabel('Correo del Jefe de Control').fill(email);
    await page.getByRole('button', { name: 'Invitar entidad' }).click();
    await expect(entity).toContainText('Correo enviado');

    await activate(headPage, request, email);
    await signInActivated(headPage, email);
    await expect(moduleNav(headPage)).toBeVisible();
  });

  await test.step('deactivate it', async () => {
    await entity.getByRole('button', { name: 'Dar de baja' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel(/^Nota/).fill('Falta de pago');
    await dialog.getByRole('button', { name: 'Dar de baja' }).click();

    await expect(entity).toContainText('De baja desde el');
    await expect(entity).toContainText('Falta de pago');
    await expect(entity).not.toContainText('no pudimos');
  });

  await test.step('the open session ends, and the account no longer signs in', async () => {
    await headPage.goto('/');
    await expect(headPage.getByRole('link', { name: 'Iniciar sesión' })).toBeVisible();
    await signInActivated(headPage, email);
    await expect(headPage.getByText(/account is disabled/i)).toBeVisible();
  });

  await test.step('reactivate it, and the head signs in again', async () => {
    await entity.getByRole('button', { name: 'Reactivar' }).click();
    await expect(entity.getByRole('button', { name: 'Dar de baja' })).toBeVisible();
    await expect(entity).not.toContainText('De baja desde el');

    await signInActivated(headPage, email);
    await expect(moduleNav(headPage)).toBeVisible();
  });
});
