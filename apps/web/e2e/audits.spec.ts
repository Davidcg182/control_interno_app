import { readFile } from 'node:fs/promises';
import {
  type BrowserContext,
  devices,
  expect,
  type Locator,
  type Page,
  test,
} from '@playwright/test';
import { createAudit, moduleNav, signIn, withOfficialPlanForm } from './support';

// National norms the development corpus has in force.
const law87 = 'Ley 87 de 1993';
const decree1083 = 'Decreto 1083 de 2015';
const chosenNorms = (page: Page) =>
  page.getByRole('list', { name: 'Normas de la auditoría' }).getByRole('listitem');
const auditSteps = (page: Page) =>
  page.getByRole('list', { name: 'Pasos de la auditoría' }).getByRole('listitem');

type Session = Awaited<ReturnType<BrowserContext['storageState']>>;
let headSession: Session;
let auditorSession: Session;
let assistantSession: Session;

// Once for the file: every sign-in counts for the limit of the API, which the whole suite shares.
test.beforeAll(async ({ browser }) => {
  const sessionOf = async (username: string) => {
    const context = await browser.newContext();
    await signIn(await context.newPage(), username, '/audits');
    await expect(moduleNav(context.pages()[0] as Page)).toBeVisible();
    const session = await context.storageState();
    await context.close();
    return session;
  };
  headSession = await sessionOf('jefe');
  auditorSession = await sessionOf('auditor');
  assistantSession = await sessionOf('auxiliar');
});

test('the head creates an audit and starts its plan, and its lead finishes and downloads it', async ({
  browser,
}) => {
  // The whole life of a plan with two people: close to the 30 s a test gets by default.
  test.setTimeout(60_000);
  const title = `Auditoría e2e ${String(Date.now())}`;
  const head = await (await browser.newContext({ storageState: headSession })).newPage();
  const auditor = await (await browser.newContext({ storageState: auditorSession })).newPage();

  await test.step('the head creates it and names the auditor', async () => {
    await head.goto('/audits');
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
    await auditSteps(phone).nth(2).getByRole('button').tap({ force: true });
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
    await expect(buttons).toHaveCount(4);
    const scrollTop = () => laptop.evaluate(() => window.scrollY);
    expect(await scrollTop()).toBe(0);

    await buttons.first().focus();
    for (let index = 0; index < 4; index += 1) {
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
    await buttons.nth(2).blur();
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

  await test.step('the head opens the plan from its step, and leaving it half written asks first', async () => {
    await auditSteps(head)
      .getByRole('link', { name: /Plan de auditoría/ })
      .click();
    await expect(head.getByRole('heading', { name: 'Plan de auditoría' })).toBeVisible();
    // Only what it lacks: asking would spend the daily quota of the model in every run.
    await expect(head.getByText('Primero completa el objetivo y el alcance.')).toBeVisible();
    await expect(head.getByRole('button', { name: 'Sugerir con IA' })).toBeDisabled();
    await head.getByLabel('Objetivo').fill('Verificar el proceso');
    await expect(head.getByText('Primero completa el alcance.')).toBeVisible();
    await head.getByRole('button', { name: 'Agregar criterio' }).click();
    const criterion = head.getByRole('group', { name: 'Criterio 1' });
    await criterion.getByLabel('Norma').selectOption(law87);
    await criterion.getByLabel('Texto').fill('Artículo 2');

    await head.getByRole('link', { name: '← Auditoría' }).click();
    await head.getByRole('button', { name: 'Seguir escribiendo' }).click();
    await expect(head.getByLabel('Objetivo')).toHaveValue('Verificar el proceso');
    await head.getByRole('button', { name: 'Guardar plan' }).click();
    await expect(head.getByText('Plan guardado.')).toBeVisible();
  });

  await test.step('the auditor leads it and cannot create audits', async () => {
    await auditor.goto('/audits');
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

  await test.step('the auditor finishes the plan the head started', async () => {
    await auditSteps(auditor)
      .getByRole('link', { name: /Plan de auditoría/ })
      .click();
    await expect(auditor.getByLabel('Objetivo')).toHaveValue('Verificar el proceso');
    await auditor.getByLabel('Fecha de inicio').fill('2026-12-10');
    await auditor.getByLabel('Fecha de finalización').fill('2026-12-09');
    await auditor.getByRole('button', { name: 'Agregar actividad' }).click();
    const activity = auditor.getByRole('group', { name: 'Actividad 1' });
    await activity.getByLabel('Proceso o actividad').fill('Reunión de apertura');
    await activity.getByLabel('Hora de inicio').fill('08:00');
    await expect(auditor.getByRole('button', { name: 'Descargar Word' })).toBeDisabled();
    await auditor.getByRole('button', { name: 'Guardar plan' }).click();
    await expect(
      auditor.getByText('Debe ser igual o posterior a la fecha de inicio.'),
    ).toBeVisible();

    await auditor.getByLabel('Fecha de finalización').fill('2026-12-20');
    await auditor.getByRole('button', { name: 'Guardar plan' }).click();
    await expect(auditor.getByText('Plan guardado.')).toBeVisible();
    await auditor.reload();
    await expect(auditor.getByLabel('Fecha de finalización')).toHaveValue('2026-12-20');
    await expect(activity.getByLabel('Hora de inicio')).toHaveValue('08:00');
  });

  await test.step('the norm of a criterion can no longer be removed, not even by the head', async () => {
    await head.goto(new URL(head.url()).pathname.replace(/\/plan$/, '/regulations'));
    await expect(head.getByRole('checkbox', { name: law87 })).toBeDisabled();
    await expect(head.getByText('Usada en el criterio 1 del plan')).toBeVisible();
    await head.getByRole('link', { name: 'Volver a la auditoría' }).click();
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

  await test.step('the head takes the lead: the auditor stays in the audit and only reads the plan', async () => {
    await head.getByLabel('Cambiar auditor líder').selectOption('Jefe de desarrollo');
    await head.getByRole('button', { name: 'Cambiar líder' }).click();
    await expect(head.getByRole('definition').filter({ hasText: 'Auditor líder' })).toBeVisible();

    await auditor.reload();
    await expect(auditor.getByLabel('Objetivo')).toHaveValue('Verificar el proceso');
    await expect(auditor.getByLabel('Objetivo')).not.toBeEditable();
    await expect(auditor.getByRole('button', { name: 'Guardar plan' })).toHaveCount(0);
    await auditor.getByRole('link', { name: '← Auditoría' }).click();
    await expect(
      auditor.getByRole('definition').filter({ hasText: 'Auditor acompañante' }),
    ).toBeVisible();
  });
});

const inkIn = (box: Locator) =>
  box.evaluate((canvas: HTMLCanvasElement) => {
    const { data } = canvas.getContext('2d')?.getImageData(0, 0, 600, 200) ?? { data: [] };
    return data.filter((value, i) => i % 4 === 3 && value > 0).length;
  });

// A zigzag inside the box, in page coordinates.
async function zigzagIn(box: Locator) {
  await box.scrollIntoViewIfNeeded();
  const bounds = await box.boundingBox();
  if (!bounds) throw new Error('The box is not on the page');
  const { x, y, width, height } = bounds;
  return Array.from({ length: 9 }, (_, i) => ({
    x: x + width * (0.1 + i * 0.1),
    y: y + height * (i % 2 === 0 ? 0.2 : 0.8),
  }));
}

async function signWithMouse(page: Page, box: Locator) {
  const [start, ...rest] = await zigzagIn(box);
  if (!start) return;
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  for (const point of rest) await page.mouse.move(point.x, point.y, { steps: 5 });
  await page.mouse.up();
}

// Real touches: Playwright only taps, and a drag is what could scroll the page.
async function signWithFinger(page: Page, box: Locator) {
  const points = await zigzagIn(box);
  const browser = await page.context().newCDPSession(page);
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', touchPoints: typeof points) =>
    browser.send('Input.dispatchTouchEvent', { type, touchPoints });
  await send('touchStart', points.slice(0, 1));
  for (const point of points.slice(1)) await send('touchMove', [point]);
  await send('touchEnd', []);
}

async function downloadFrom(page: Page, button: Locator) {
  const [download] = await Promise.all([page.waitForEvent('download'), button.click()]);
  await expect(button).toBeEnabled();
  return { name: download.suggestedFilename(), bytes: await readFile(await download.path()) };
}

test('the lead approves and signs the plan, starts a new version, and the team writes the checklist', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const title = `Aprobación e2e ${String(Date.now())}`;
  const head = await (await browser.newContext({ storageState: headSession })).newPage();
  const lead = await (await browser.newContext({ storageState: auditorSession })).newPage();
  const leadBox = 'Firma del auditor líder';
  const ownerBox = 'Firma del líder del proceso';
  const approve = (page: Page) => page.getByRole('button', { name: 'Aprobar plan' });
  const downloads = (page: Page) => page.getByRole('button', { name: /^Descargar PDF/ });

  await createAudit(head, title, 'Auditor de desarrollo');
  await head.getByRole('link', { name: 'Elegir normas' }).click();
  await head.getByRole('checkbox', { name: law87 }).check();
  await head.getByRole('button', { name: 'Guardar normas' }).click();
  await expect(chosenNorms(head)).toHaveText([law87]);
  const auditPath = new URL(head.url()).pathname;
  const restoreForm = await withOfficialPlanForm(head);
  // The home has five by group: the rest has to be asked for.
  const home = await lead.context().newPage();
  const taskInHome = async () => {
    await home.goto('/home');
    const tasks = home.getByRole('region', { name: 'Por hacer' });
    await expect(tasks).toBeVisible();
    await expect(tasks.getByText('Cargando…')).toHaveCount(0);
    for (const more of await tasks.getByRole('button', { name: /^Mostrar/ }).all()) {
      await more.click();
    }
    return tasks.getByRole('listitem').filter({ hasText: title });
  };

  try {
    await test.step('the lead is told what is missing and completes the plan', async () => {
      const task = await taskInHome();
      await expect(task).toContainText('Plan sin aprobar');
      await task.getByRole('link', { name: title }).click();
      await expect(home).toHaveURL(`${auditPath}/plan`);
      await lead.goto(`${auditPath}/plan`);
      await expect(approve(lead)).toBeDisabled();
      const missing = lead.getByRole('list', { name: 'Falta para aprobar' });
      await missing.getByRole('link', { name: 'Lugar de cierre' }).click();
      await expect(lead.getByLabel('Lugar de cierre')).toBeFocused();

      for (const [label, value] of Object.entries({
        'Fecha de inicio': '2027-01-04',
        'Fecha de finalización': '2027-01-15',
        'Auditoría No.': '01-2027',
        Objetivo: 'Verificar el proceso',
        'Área a auditar': 'Secretaría de prueba',
        'Proceso a auditar': 'Proceso de prueba',
        'Líder del proceso': 'Persona Ficticia',
        'Otros notificados': 'Ninguno',
        Alcance: 'Vigencia 2026',
        Recursos: 'Equipo auditor',
        'Riesgos y oportunidades': 'Riesgo de prueba',
        Metodología: 'Revisión de documentos',
        'Fecha de apertura': '2027-01-04',
        'Hora de apertura': '08:00',
        'Lugar de apertura': 'Sala 1',
        'Fecha de cierre': '2027-01-15',
        'Hora de cierre': '16:00',
        'Lugar de cierre': 'Sala 1',
      })) {
        await lead.getByLabel(label, { exact: true }).fill(value);
      }
      await lead.getByRole('button', { name: 'Agregar criterio' }).click();
      const criterion = lead.getByRole('group', { name: 'Criterio 1' });
      await criterion.getByLabel('Norma').selectOption(law87);
      await criterion.getByLabel('Texto').fill('Artículo 2');
      await lead.getByRole('button', { name: 'Agregar actividad' }).click();
      const activity = lead.getByRole('group', { name: 'Actividad 1' });
      for (const [label, value] of Object.entries({
        'Proceso o actividad': 'Reunión de apertura',
        Auditado: 'Equipo auditado',
        Auditor: 'Equipo auditor',
        Fecha: '2027-01-04',
        'Hora de inicio': '08:00',
        'Hora final': '09:00',
        Lugar: 'Sala 1',
      })) {
        await activity.getByLabel(label, { exact: true }).fill(value);
      }
      await lead.getByRole('button', { name: 'Guardar plan' }).click();
      await expect(lead.getByText('Plan guardado.')).toBeVisible();
      await expect(missing).toHaveCount(0);
    });

    await test.step('signs with the mouse, erases it, signs again and approves', async () => {
      await approve(lead).click();
      const box = lead.getByRole('img', { name: leadBox });
      await signWithMouse(lead, box);
      expect(await inkIn(box)).toBeGreaterThan(500);
      await lead.getByRole('button', { name: 'Borrar firma del auditor líder' }).click();
      expect(await inkIn(box)).toBe(0);
      await signWithMouse(lead, box);
      await expect(lead.getByText('Quedará pendiente la del líder del proceso.')).toBeVisible();
      await lead.getByRole('button', { name: 'Aprobar y bloquear' }).click();

      await expect(lead.getByText(/aprobada por Auditor de desarrollo/)).toBeVisible({
        timeout: 20_000,
      });
      await expect(lead.getByText('Falta la firma del líder del proceso.')).toBeVisible();
      await expect(lead.getByLabel('Objetivo')).not.toBeEditable();
      await expect(await taskInHome()).toContainText('Falta la firma del líder del proceso');
    });

    await test.step('the next step is available and the norms are locked, also for the head', async () => {
      await head.goto(auditPath);
      await expect(auditSteps(head).nth(0)).toContainText('Completado');
      await expect(auditSteps(head).nth(1)).toContainText('Habilitado');
      await head.getByRole('link', { name: 'Ver normas' }).click();
      await expect(head.getByText(/El plan ya está aprobado/)).toBeVisible();
      await expect(head.getByRole('checkbox')).toHaveCount(0);
    });

    await test.step('two downloads are the same document, and it is uploaded as the signed one', async () => {
      const first = await downloadFrom(lead, downloads(lead));
      const second = await downloadFrom(lead, downloads(lead));
      expect(first.name).toBe(`FO-EM-03 - ${title} - versión 1.pdf`);
      expect(first.bytes.subarray(0, 5).toString('latin1')).toBe('%PDF-');
      expect(second.bytes.equals(first.bytes)).toBe(true);

      await lead
        .getByLabel('Documento firmado (.pdf)')
        .setInputFiles({ name: 'firmado.pdf', mimeType: 'application/pdf', buffer: first.bytes });
      await lead.getByRole('checkbox', { name: /trae las dos firmas/ }).check();
      await lead.getByRole('button', { name: 'Subir documento firmado' }).click();
      await expect(downloads(lead)).toHaveCount(2);
      await expect(lead.getByText(/Falta la firma/)).toHaveCount(0);
      await expect(await taskInHome()).toHaveCount(0);
    });

    await test.step('a new version reopens the step and keeps the annulled one', async () => {
      await lead.getByRole('button', { name: 'Crear una versión nueva' }).click();
      await lead.getByLabel('Motivo').fill('Cambia el objetivo de la auditoría');
      await lead.getByRole('button', { name: 'Crear versión' }).click();
      const previous = lead.getByRole('list', { name: 'Versiones anteriores' });
      await expect(previous).toContainText('Cambia el objetivo de la auditoría');
      await expect(previous.getByRole('button', { name: /^Descargar PDF/ })).toHaveCount(2);
      await lead.getByLabel('Objetivo').fill('Verificar el proceso corregido');
      await lead.getByRole('button', { name: 'Guardar plan' }).click();
      await expect(lead.getByText('Plan guardado.')).toBeVisible();
      await head.goto(auditPath);
      await expect(auditSteps(head).nth(1)).toContainText('Bloqueado');
      await expect(await taskInHome()).toContainText('Plan por aprobar de nuevo');
    });

    await test.step('on a phone it is signed with the finger, without moving the page', async () => {
      const touch = await browser.newContext({
        ...devices['Pixel 7'],
        storageState: await head.context().storageState(),
      });
      const phone = await touch.newPage();
      await phone.goto(`${auditPath}/plan`);
      // Wider than the screen, the browser shrinks the page and squeezes it behind a dialog.
      const width = () => phone.evaluate(() => document.documentElement.scrollWidth);
      expect(await width()).toBe(devices['Pixel 7'].viewport.width);
      await approve(phone).tap();
      const scrolled = () =>
        phone.evaluate(() => [
          window.scrollY,
          document.querySelector('[role=dialog]')?.scrollTop ?? -1,
        ]);
      for (const name of [leadBox, ownerBox]) {
        const box = phone.getByRole('img', { name });
        await box.scrollIntoViewIfNeeded();
        const before = await scrolled();
        await signWithFinger(phone, box);
        expect(await inkIn(box)).toBeGreaterThan(500);
        expect(await scrolled()).toEqual(before);
      }
      await phone.getByRole('button', { name: 'Aprobar y bloquear' }).tap();

      await expect(phone.getByText(/Versión 2, aprobada/)).toBeVisible({ timeout: 20_000 });
      await expect(phone.getByText(/Falta la firma/)).toHaveCount(0);
      await touch.close();
    });

    await test.step('the assistant adds a question on a narrow phone', async () => {
      await head.goto(auditPath);
      await head.getByLabel('Agregar participante').selectOption('Auxiliar de desarrollo');
      await head.getByRole('button', { name: 'Agregar', exact: true }).click();
      await expect(head.getByRole('list', { name: 'Participantes' })).toContainText(
        'Auxiliar de desarrollo',
      );
      const touch = await browser.newContext({
        ...devices['Pixel 7'],
        viewport: { width: 360, height: 740 },
        storageState: assistantSession,
      });
      const phone = await touch.newPage();
      await phone.goto(auditPath);
      await auditSteps(phone)
        .getByRole('link', { name: /Lista de verificación/ })
        .tap();
      await phone.getByRole('button', { name: 'Agregar pregunta en Planear' }).tap();
      await phone.getByLabel('Pregunta', { exact: true }).fill('¿Existe un manual vigente?');
      await phone.getByLabel('Criterio del plan').selectOption(`${law87} · Artículo 2`);
      // Wider than the screen, the page would scroll sideways (CA15).
      const width = () => phone.evaluate(() => document.documentElement.scrollWidth);
      expect(await width()).toBe(360);
      await phone.getByRole('button', { name: 'Guardar pregunta' }).tap();

      await expect(phone.getByText('Pregunta guardada.')).toBeVisible();
      await expect(phone.getByRole('region', { name: 'Planear (1)' })).toContainText(
        'Último cambio: Auxiliar de desarrollo',
      );
      expect(await width()).toBe(360);
      await touch.close();
    });

    await test.step('the lead edits that question and downloads the checklist', async () => {
      await lead.goto(`${auditPath}/checklist`);
      await lead.getByRole('button', { name: 'Editar pregunta 1 de Planear' }).click();
      await lead.getByLabel('Pregunta', { exact: true }).fill('¿El manual está vigente?');
      await lead.getByRole('button', { name: 'Guardar pregunta' }).click();
      await expect(lead.getByRole('region', { name: 'Planear (1)' })).toContainText(
        '¿El manual está vigente?',
      );
      const word = await downloadFrom(lead, lead.getByRole('button', { name: 'Descargar Word' }));
      expect(word.name).toBe(`FO-EM-04 - ${title}.docx`);
      expect(word.bytes.subarray(0, 2).toString('latin1')).toBe('PK');
    });
  } finally {
    await restoreForm();
  }
});
