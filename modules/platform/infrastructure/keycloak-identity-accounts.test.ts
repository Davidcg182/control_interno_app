import { newId } from '@app/kernel/id';
import { err, ok } from '@app/kernel/result';
import { describe, expect, it } from 'vitest';
import { describeIdentityAccountsContract } from '../application/testing/identity-accounts-contract.ts';
import { createKeycloakIdentityAccounts } from './keycloak-identity-accounts.ts';
import {
  type AdminReply,
  type AdminRequest,
  answeredMs,
  muteMs,
  startAdminServer,
  tokenReply,
} from './testing/fake-admin-server.ts';

interface KeycloakUser {
  id: string;
  email: string;
  emailVerified: boolean;
  enabled: boolean;
  credentials: { type: string }[];
}

const usersPath = '/admin/realms/control-interno/users';

// The part of Keycloak 26.8 the adapter uses.
function keycloak(users: KeycloakUser[]) {
  const search = (url: URL): AdminReply => {
    if (url.searchParams.get('exact') !== 'true') return { status: 400 };
    return { status: 200, body: users.filter((u) => u.email === url.searchParams.get('email')) };
  };
  const create = (request: AdminRequest): AdminReply => {
    const { email, enabled } = JSON.parse(request.body) as KeycloakUser;
    if (users.some((u) => u.email === email)) return { status: 409 };
    const id = newId();
    users.push({ id, email, enabled, emailVerified: false, credentials: [] });
    return { status: 201, headers: { location: `${request.url.origin}${usersPath}/${id}` } };
  };
  return (request: AdminRequest): AdminReply => {
    const { method, url } = request;
    if (url.pathname === usersPath) return method === 'POST' ? create(request) : search(url);
    const [id, action] = url.pathname.slice(usersPath.length + 1).split('/');
    const user = users.find((u) => u.id === id);
    if (!user) return { status: 404 };
    if (action === 'credentials') return { status: 200, body: user.credentials };
    if (action === 'execute-actions-email') return { status: user.enabled ? 204 : 400 };
    if (method === 'DELETE') users.splice(users.indexOf(user), 1);
    if (method === 'PUT') Object.assign(user, JSON.parse(request.body));
    return method === 'GET' ? { status: 200, body: user } : { status: 204 };
  };
}

async function setup(override: { reply?: AdminReply | 'mute' } = {}, timeoutMs = answeredMs) {
  const users: KeycloakUser[] = [];
  const answer = keycloak(users);
  const { origin, requests } = await startAdminServer((request) => {
    if (request.url.pathname === '/realms/control-interno/protocol/openid-connect/token') {
      return tokenReply();
    }
    return override.reply ?? answer(request);
  });
  const accounts = createKeycloakIdentityAccounts({
    issuer: `${origin}/realms/control-interno`,
    clientId: 'control-interno-accounts',
    clientSecret: 'secret',
    timeoutMs,
  });
  return { accounts, users, requests, override };
}

describeIdentityAccountsContract('Keycloak', async () => {
  const { accounts, users, override } = await setup();
  return {
    accounts,
    activate: (subject) => {
      const user = users.find((u) => u.id === subject);
      Object.assign(user ?? {}, { emailVerified: true, credentials: [{ type: 'password' }] });
    },
    breakDown: () => {
      override.reply = { status: 500, body: { error: 'unknown_error' } };
    },
  };
});

describe('Keycloak identity accounts', () => {
  it('sends the provider the email and a fixed name, never one somebody typed', async () => {
    const { accounts, requests } = await setup();

    await accounts.create('luis@itagui.gov.co');

    expect(JSON.parse(requests.at(-1)?.body ?? '')).toEqual({
      username: 'luis@itagui.gov.co',
      email: 'luis@itagui.gov.co',
      firstName: 'Usuario',
      lastName: 'invitado',
      enabled: true,
      emailVerified: false,
    });
  });

  it('asks for a link of seven days to verify the email and set a password', async () => {
    const { accounts, requests } = await setup();
    const created = await accounts.create('luis@itagui.gov.co');

    await accounts.sendActivation(created.ok ? created.value.subject : '');

    const sent = requests.at(-1);
    expect(sent?.url.searchParams.get('lifespan')).toBe('604800');
    expect(sent?.body).toBe('["VERIFY_EMAIL","UPDATE_PASSWORD"]');
  });

  // Verifying the email and leaving before the password would otherwise lock the person out.
  it('sends the link again to who verified the email but set no password', async () => {
    const { accounts, users } = await setup();
    const created = await accounts.create('luis@itagui.gov.co');
    Object.assign(users[0] ?? {}, { emailVerified: true });

    expect(await accounts.sendActivation(created.ok ? created.value.subject : '')).toEqual(
      ok('sent'),
    );
  });

  it('keeps a strange subject inside the users path', async () => {
    const { accounts, requests } = await setup();

    await accounts.find({ subject: '../clients?x=1' });

    expect(requests.at(-1)?.url.pathname).toBe(`${usersPath}/..%2Fclients%3Fx%3D1`);
  });

  it.each<[string, AdminReply | 'mute']>([
    ['does not answer', 'mute'],
    ['answers something else', { status: 200, body: { unexpected: true } }],
    ['refuses the service account', { status: 403 }],
  ])('answers identity_unavailable when the provider %s', async (_case, reply) => {
    const { accounts } = await setup({ reply }, reply === 'mute' ? muteMs : undefined);

    expect(await accounts.find({ email: 'luis@itagui.gov.co' })).toEqual(
      err('identity_unavailable'),
    );
    expect(await accounts.find({ subject: 'x' })).toEqual(err('identity_unavailable'));
    expect(await accounts.create('luis@itagui.gov.co')).toEqual(err('identity_unavailable'));
  });
});
