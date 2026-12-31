import { readFile } from 'node:fs/promises';
import { devices, expect, type Page, test } from '@playwright/test';
import { createAudit, moduleNav, signIn } from './support';

// National norms the development corpus has in force.
const law87 = 'Ley 87 de 1993';
const decree1083 = 'Decreto 1083 de 2015';
const chosenNorms = (page: Page) =>
  page.getByRole('list', { name: 'Normas de la auditoría' }).getByRole('listitem');
const auditSteps = (page: Page) =>
  page.getByRole('list', { name: 'Pasos de la auditoría' }).getByRole('listitem');

test('the head creates an audit for an auditor, who finds it as its lead and adds norms', async ({
  browser,
}) => {
  const title = `Auditoría e2e ${String(Date.now())}`;
  const head = await (await browser.newContext()).newPage();
  const auditor = await (await browser.newContext()).newPage();

  await test.step('the head creates it and names the auditor', async () => {
    await signIn(head, 'jefe', '/audits');
    await expect(head.getByRole('link', { name: 'Nueva auditoría' })).toBeVisible();
    await createAudit(head, title, 'Auditor de desarrollo');

    await expect(head.getByText('No participas')).toBeVisible();
    await expect(head.getByRole('list', { name: 'Participantes' })).toContainText(
      'Auditor de desarrollo',
    );
  });

  await test.step('the head sees the first step available and the rest locked', async () => {
    await expect(auditSteps(head)).toHaveText([
      /Plan de auditoría.*Habilitado/,
      /Lista de verificación.*Bloqueado/,
      /Informe preliminar.*Bloqueado/,
      /Evaluación del auditor.*Bloqueado/,
      /Informe definitivo.*Bloqueado/,
      /Plan de mejoramiento.*Bloqueado/,
    ]);
  });

  await test.step('touching a step says it is not available yet, and touching outside closes it', async () => {
    const touch = await browser.newContext({
      ...devices['Pixel 7'],
      storageState: await head.context().storageState(),
    });
    const phone = await touch.newPage();
    await phone.goto(new URL(head.url()).pathname);
    const notice = phone.getByRole('tooltip');

    // Forced: Playwright waits for an aria-disabled button to be enabled. The touch is still real.
    await auditSteps(phone).first().getByRole('button').tap({ force: true });
    await expect(notice).toHaveText('Disponible próximamente');
    // Long enough for a late close: the notice must not vanish on its own.
    await phone.waitForTimeout(1_000);
    await expect(notice).toBeVisible();
    await expect(phone).toHaveURL(head.url());

    await phone.getByRole('heading', { name: title }).tap();
    await expect(notice).toHaveCount(0);
    await touch.close();
  });

  await test.step('reaching a step with the keyboard says so too, even if the page has to scroll', async () => {
    const short = await browser.newContext({
      viewport: { width: 1366, height: 650 },
      storageState: await head.context().storageState(),
    });
    const laptop = await short.newPage();
    await laptop.goto(new URL(head.url()).pathname);
    const buttons = auditSteps(laptop).getByRole('button');
    await expect(buttons).toHaveCount(6);
    const scrollTop = () => laptop.evaluate(() => window.scrollY);
    expect(await scrollTop()).toBe(0);

    await buttons.first().focus();
    for (let index = 0; index < 6; index += 1) {
      if (index > 0) await laptop.keyboard.press('Tab');
      await expect(buttons.nth(index)).toBeFocused();
      // The scroll closes the notice a moment after it opens: look once that is over.
      await laptop.waitForTimeout(300);
      await expect(buttons.nth(index)).toHaveAccessibleDescription('Disponible próximamente');
      await expect(laptop.getByRole('tooltip')).toHaveCount(1);
    }
    expect(await scrollTop()).toBeGreaterThan(0);

    await laptop.keyboard.press('Escape');
    await expect(laptop.getByRole('tooltip')).toHaveCount(0);
    await laptop.keyboard.press('Shift+Tab');
    await expect(laptop.getByRole('tooltip')).toHaveCount(1);
    await buttons.nth(4).blur();
    await expect(laptop.getByRole('tooltip')).toHaveCount(0);
    await short.close();
  });

  await test.step('the head chooses a norm', async () => {
    await expect(head.getByText('Faltan las normas')).toBeVisible();
    await head.getByRole('link', { name: 'Elegir normas' }).click();
    await head.getByRole('checkbox', { name: law87 }).check();
    await head.getByRole('button', { name: 'Guardar normas' }).click();

    await expect(chosenNorms(head)).toHaveText([law87]);
    await expect(head.getByText('Faltan las normas')).toHaveCount(0);
  });

  await test.step('the auditor leads it and cannot create audits', async () => {
    await signIn(auditor, 'auditor', '/audits');
    await expect(moduleNav(auditor).getByRole('link')).toHaveText(['Auditorías']);
    await expect(auditor.getByRole('link', { name: 'Nueva auditoría' })).toHaveCount(0);
    await auditor.getByRole('link', { name: new RegExp(title) }).click();

    await expect(
      auditor.getByRole('definition').filter({ hasText: 'Auditor líder' }),
    ).toBeVisible();
    await expect(auditor.getByLabel('Cambiar auditor líder')).toHaveCount(0);
  });

  await test.step('the auditor adds a norm and removes only that one', async () => {
    await auditor.getByRole('link', { name: 'Cambiar normas' }).click();
    await expect(auditor.getByRole('checkbox', { name: law87 })).toBeDisabled();
    await auditor.getByRole('checkbox', { name: decree1083 }).check();
    await auditor.getByRole('button', { name: 'Guardar normas' }).click();
    await expect(chosenNorms(auditor)).toHaveText([decree1083, law87]);

    await auditor.getByRole('link', { name: 'Cambiar normas' }).click();
    await auditor.getByRole('checkbox', { name: decree1083 }).uncheck();
    await auditor.getByRole('button', { name: 'Guardar normas' }).click();
    await expect(chosenNorms(auditor)).toHaveText([law87]);
  });

  // Whether the form is the official one or the provisional one depends on the development data.
  for (const [name, extension, signature] of [
    ['Word', 'docx', 'PK'],
    ['PDF', 'pdf', '%PDF-'],
  ] as const) {
    await test.step(`the auditor downloads the plan in ${name}`, async () => {
      const [download] = await Promise.all([
        auditor.waitForEvent('download'),
        auditor.getByRole('button', { name: `Descargar ${name}` }).click(),
      ]);

      expect(download.suggestedFilename()).toBe(`FO-EM-03 - ${title}.${extension}`);
      const start = (await readFile(await download.path())).subarray(0, signature.length);
      expect(start.toString('latin1')).toBe(signature);
      await expect(auditor.getByRole('button', { name: `Descargar ${name}` })).toBeEnabled();
    });
  }

  await test.step('the head takes the lead and the auditor stays in the audit', async () => {
    await head.getByLabel('Cambiar auditor líder').selectOption('Jefe de desarrollo');
    await head.getByRole('button', { name: 'Cambiar líder' }).click();
    await expect(head.getByRole('definition').filter({ hasText: 'Auditor líder' })).toBeVisible();

    await auditor.reload();
    await expect(
      auditor.getByRole('definition').filter({ hasText: 'Auditor acompañante' }),
    ).toBeVisible();
  });
});
