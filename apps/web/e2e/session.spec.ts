import { expect, test } from '@playwright/test';

const auditorPassword = process.env.KEYCLOAK_AUDITOR_PASSWORD;

test('an auditor signs in through the API, sees only Audits and signs out', async ({
  page,
  context,
}) => {
  if (!auditorPassword) throw new Error('Set KEYCLOAK_AUDITOR_PASSWORD in .env');

  await test.step('sign in from a protected route and come back to it', async () => {
    await page.goto('/audits');
    await page.getByRole('link', { name: 'Iniciar sesión' }).click();
    await page.locator('#username').fill('auditor');
    await page.locator('#password').fill(auditorPassword);
    await page.locator('#kc-login').click();

    await expect(page).toHaveURL('/audits');
    const moduleNav = page.getByRole('navigation', { name: 'Módulos' });
    await expect(moduleNav.getByRole('link')).toHaveText(['Auditorías']);
    await expect(page.getByRole('heading', { name: 'Auditorías' })).toBeVisible();
  });

  await test.step('the session cookie is out of reach of scripts', async () => {
    const sessionCookie = (await context.cookies()).find(({ name }) => name === '__Host-session');
    expect(sessionCookie).toMatchObject({ httpOnly: true, secure: true, sameSite: 'Strict' });
    expect(await page.evaluate(() => document.cookie)).not.toContain('__Host-session');
  });

  await test.step('sign out at the API, confirm at the provider and land on the sign-in page', async () => {
    const logoutResponse = page.waitForResponse(
      (response) =>
        response.url().endsWith('/api/auth/logout') && response.request().method() === 'POST',
    );
    await page.getByRole('button', { name: 'Cerrar sesión' }).click();
    expect((await logoutResponse).status()).toBe(200);

    await page.locator('#kc-logout').click();
    await expect(page).toHaveURL('/');
    await expect(page.getByRole('link', { name: 'Iniciar sesión' })).toBeVisible();
    expect((await page.request.get('/api/me')).status()).toBe(401);
  });
});
