import { type APIRequestContext, expect, type Page } from '@playwright/test';

// Every user of the development realm shares the password of the local .env.
const password = process.env.KEYCLOAK_AUDITOR_PASSWORD;

export async function signIn(page: Page, username: string, path: string) {
  if (!password) throw new Error('Set KEYCLOAK_AUDITOR_PASSWORD in .env');
  await page.goto(path);
  await page.getByRole('link', { name: 'Iniciar sesión' }).click();
  await page.locator('#username').fill(username);
  await page.locator('#password').fill(password);
  await page.locator('#kc-login').click();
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

// Signs up at Keycloak with the email, follows the verification link it sends and sets a password.
export async function signUp(page: Page, request: APIRequestContext, email: string) {
  await page.goto('/');
  await page.getByRole('link', { name: 'Iniciar sesión' }).click();
  await page.getByRole('link', { name: 'Register' }).click();
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('First name').fill('Persona');
  await page.getByLabel('Last name').fill('Invitada');
  await page.getByRole('button', { name: 'Register' }).click();
  const verification = await emailTo(request, email, /verif/i);
  const link = /https?:\/\/localhost:8080\S+/.exec(verification)?.[0];
  if (!link) throw new Error('No verification link in the email');
  await page.goto(link);
  // Keycloak 26.8 asks for the password last, as a required action.
  await page.getByLabel('New Password').fill(newAccountPassword);
  await page.getByLabel('Confirm password').fill(newAccountPassword);
  await page.getByRole('button', { name: 'Submit' }).click();
}
