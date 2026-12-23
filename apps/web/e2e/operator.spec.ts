import { expect, test } from '@playwright/test';
import { emailTo, moduleNav, signIn } from './support';

test('the operator invites an entity with its first head and revokes the invitation', async ({
  page,
  request,
}) => {
  // New each run: an email can only be registered once in the platform.
  const stamp = String(Date.now());
  const entityName = `Alcaldía e2e ${stamp}`;
  const email = `e2e-jefe-${stamp}@control-interno.test`;
  const entity = page.getByRole('region', { name: entityName });

  await test.step('sign in with a password and see only the entities', async () => {
    await signIn(page, 'operador', '/entities');
    await expect(page.getByRole('heading', { name: 'Entidades' })).toBeVisible();
    await expect(moduleNav(page).getByRole('link')).toHaveText(['Entidades']);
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
});

test('a head of control neither sees nor opens the entities', async ({ page }) => {
  await signIn(page, 'jefe', '/entities');

  await expect(page.getByText('Sin acceso')).toBeVisible();
  await expect(moduleNav(page).getByRole('link')).toHaveText(['Auditorías', 'Equipo']);
});
