import { expect, test } from '@playwright/test';

const auditorPassword = process.env.KEYCLOAK_AUDITOR_PASSWORD;

test('an auditor creates an empty audit, lands on its detail and finds it in the list', async ({
  page,
}) => {
  if (!auditorPassword) throw new Error('Set KEYCLOAK_AUDITOR_PASSWORD in .env');
  const title = `Auditoría e2e ${String(Date.now())}`;

  await test.step('sign in and see only Audits', async () => {
    await page.goto('/audits');
    await page.getByRole('link', { name: 'Iniciar sesión' }).click();
    await page.locator('#username').fill('auditor');
    await page.locator('#password').fill(auditorPassword);
    await page.locator('#kc-login').click();

    await expect(page).toHaveURL('/audits');
    const moduleNav = page.getByRole('navigation', { name: 'Módulos' });
    await expect(moduleNav.getByRole('link')).toHaveText(['Auditorías']);
  });

  await test.step('create the audit with a title and land on its detail', async () => {
    await page.getByRole('link', { name: 'Nueva auditoría' }).click();
    await page.getByLabel('Título').fill(title);
    const created = page.waitForResponse(
      (response) =>
        response.url().endsWith('/api/audits') && response.request().method() === 'POST',
    );
    await page.getByRole('button', { name: 'Crear auditoría' }).click();
    expect((await created).status()).toBe(201);

    await expect(page).toHaveURL(/\/audits\/[0-9a-f-]{36}$/);
    await expect(page.getByRole('heading', { name: title })).toBeVisible();
    await expect(page.getByText('Control Interno de Gestión')).toBeVisible();
    await expect(page.getByRole('definition').filter({ hasText: 'Auditor líder' })).toBeVisible();
  });

  await test.step('go back to the list and find it there', async () => {
    await page.getByRole('link', { name: '← Auditorías' }).click();

    await expect(page).toHaveURL('/audits');
    await expect(page.getByRole('link', { name: new RegExp(title) })).toBeVisible();
  });
});
