import { expect, type Page, test } from '@playwright/test';
import { createAudit, moduleNav, signIn } from './support';

// National norms the development corpus has in force.
const law87 = 'Ley 87 de 1993';
const decree1083 = 'Decreto 1083 de 2015';
const chosenNorms = (page: Page) =>
  page.getByRole('list', { name: 'Normas de la auditoría' }).getByRole('listitem');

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
