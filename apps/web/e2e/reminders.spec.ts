import { expect, test } from '@playwright/test';

const auditorPassword = process.env.KEYCLOAK_AUDITOR_PASSWORD;

// Tomorrow in Colombia, the zone the API judges due dates in.
function tomorrowInBogota(): string {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(new Date());
  const date = new Date(`${today}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

test('an auditor schedules a reminder for tomorrow, sees it in the bell and marks it as done', async ({
  page,
}) => {
  if (!auditorPassword) throw new Error('Set KEYCLOAK_AUDITOR_PASSWORD in .env');
  const title = `Recordatorio e2e ${String(Date.now())}`;
  const notice = page.getByRole('link', { name: new RegExp(`«${title}» está próxima a vencer`) });

  await test.step('sign in and create an audit', async () => {
    await page.goto('/audits/new');
    await page.getByRole('link', { name: 'Iniciar sesión' }).click();
    await page.locator('#username').fill('auditor');
    await page.locator('#password').fill(auditorPassword);
    await page.locator('#kc-login').click();

    await page.getByLabel('Título').fill(title);
    await page.getByRole('button', { name: 'Crear auditoría' }).click();
    await expect(page.getByRole('heading', { name: title })).toBeVisible();
  });

  await test.step('schedule the reminder for tomorrow with 1 day of early notice', async () => {
    await page.getByRole('button', { name: 'Programar recordatorio' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Fecha').fill(tomorrowInBogota());
    await dialog.getByLabel('1 día antes').check();
    const saved = page.waitForResponse(
      (response) =>
        response.url().includes('/api/reminders/audit/') && response.request().method() === 'PUT',
    );
    await dialog.getByRole('button', { name: 'Guardar' }).click();
    expect((await saved).status()).toBe(200);

    await expect(page.getByRole('button', { name: /^Recordatorio: vence el/ })).toBeVisible();
  });

  await test.step('see that it is about to be due in the bell', async () => {
    await page.getByRole('button', { name: /^Avisos: \d+$/ }).click();

    await expect(notice).toBeVisible();
  });

  await test.step('mark it as done from the bell', async () => {
    const item = page.getByRole('listitem').filter({ has: notice });
    await item.getByRole('button', { name: 'Marcar como hecho' }).click();

    await expect(notice).toHaveCount(0);
  });
});
