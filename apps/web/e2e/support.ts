import { type APIRequestContext, expect, type Page } from '@playwright/test';

// Every user of the development realm shares the password of the local .env.
const realmPassword = process.env.KEYCLOAK_AUDITOR_PASSWORD;

export async function signIn(page: Page, username: string, path: string, password = realmPassword) {
  if (!password) throw new Error('Set KEYCLOAK_AUDITOR_PASSWORD in .env');
  await page.goto(path);
  await page.getByRole('link', { name: 'Iniciar sesión' }).click();
  await page.locator('#username').fill(username);
  await page.locator('#password').fill(password);
  await page.locator('#kc-login').click();
}

// Only the head creates audits: fills the form of an already signed in head, names the lead and
// leaves the norms for later.
export async function createAudit(head: Page, title: string, lead: string) {
  await head.goto('/audits/new');
  await head.getByLabel('Título').fill(title);
  await head.getByLabel('Auditor líder').selectOption(lead);
  await head.getByRole('button', { name: 'Crear auditoría' }).click();
  await expect(head.getByRole('heading', { name: 'Normas de la auditoría' })).toBeVisible();
  await head.getByRole('link', { name: 'Elegir después' }).click();
  await expect(head.getByRole('heading', { name: title })).toBeVisible();
}

export const moduleNav = (page: Page) => page.getByRole('navigation', { name: 'Módulos' });

// Mailpit (compose.yaml) keeps every email the API and Keycloak send in development.
const mailpit = 'http://localhost:8025/api/v1';

export async function emailTo(request: APIRequestContext, address: string, subject: RegExp) {
  let text = '';
  await expect
    .poll(async () => {
      const query = encodeURIComponent(`to:"${address}"`);
      const found = (await (await request.get(`${mailpit}/search?query=${query}`)).json()) as {
        messages: { ID: string; Subject: string }[];
      };
      const message = found.messages.find((m) => subject.test(m.Subject));
      if (!message) return false;
      text = (
        (await (await request.get(`${mailpit}/message/${message.ID}`)).json()) as {
          Text: string;
        }
      ).Text;
      return true;
    })
    .toBe(true);
  return text;
}

// A throwaway account of the development realm (length 12 or more, not the email).
const newAccountPassword = 'Registro-e2e-2026!';

// Follows the link the provider emails to an invited person, and sets their first password.
export async function activate(page: Page, request: APIRequestContext, email: string) {
  const text = await emailTo(request, email, /update your account/i);
  const link = /https?:\/\/localhost:8080\S+/.exec(text)?.[0];
  if (!link) throw new Error('No activation link in the email');
  await page.goto(link);
  await page.getByRole('link', { name: /proceed/i }).click();
  await page.getByLabel('New Password').fill(newAccountPassword);
  await page.getByLabel('Confirm password').fill(newAccountPassword);
  await page.getByRole('button', { name: 'Submit' }).click();
  await expect(page.getByText('Your account has been updated.')).toBeVisible();
}

export const signInActivated = (page: Page, email: string) =>
  signIn(page, email, '/', newAccountPassword);

const wordType = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const formsPath = '/api/form-templates';

// A plan is only approved with an official form in force. Without one in the development entity it
// registers the base one, and answers how to annul it: the data stays as it was.
export async function withOfficialPlanForm(head: Page) {
  const versionId = await head.evaluate(
    async ([root, type]) => {
      const { formTemplates } = (await (await fetch(root)).json()) as {
        formTemplates: { code: string; versions: { status: string }[] }[];
      };
      const plan = formTemplates.find(({ code }) => code === 'FO-EM-03');
      if (plan?.versions.some(({ status }) => status === 'effective')) return null;
      const query = new URLSearchParams({
        code: 'FO-EM-03',
        title: 'Plan de auditoría',
        formVersion: 'e2e',
        effectiveFrom: '2020-01-01',
        fileName: 'base.docx',
      });
      const registered = await fetch(`${root}?${query.toString()}`, {
        method: 'POST',
        headers: { 'content-type': type, 'idempotency-key': crypto.randomUUID() },
        body: await (await fetch(`${root}/base/FO-EM-03`)).arrayBuffer(),
      });
      if (!registered.ok) throw new Error(`The form was refused: ${await registered.text()}`);
      return ((await registered.json()) as { versionId: string }).versionId;
    },
    [formsPath, wordType] as const,
  );
  return async () => {
    if (versionId === null) return;
    const annulled = await head.evaluate(async (path) => {
      const response = await fetch(path, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ note: 'Prueba de extremo a extremo' }),
      });
      return response.ok;
    }, `${formsPath}/versions/${versionId}/annulment`);
    expect(annulled).toBe(true);
  };
}
