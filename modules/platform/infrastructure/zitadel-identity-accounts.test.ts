import { newId } from '@app/kernel/id';
import { err, ok } from '@app/kernel/result';
import { describe, expect, it } from 'vitest';
import { describeIdentityAccountsContract } from '../application/testing/identity-accounts-contract.ts';
import {
  type AdminReply,
  type AdminRequest,
  answeredMs,
  muteMs,
  startAdminServer,
  tokenReply,
} from './testing/fake-admin-server.ts';
import { createZitadelIdentityAccounts } from './zitadel-identity-accounts.ts';

interface ZitadelUser {
  id: string;
  organizationId: string;
  email: string;
  isVerified: boolean;
  active: boolean;
  hasPassword: boolean;
}

const organizationId = '69629026806489455';
const refusal = (status: number, code: number): AdminReply => ({
  status,
  body: { code, message: 'Errors.User (COMMAND-x)' },
});
const notFound = refusal(404, 5);
const failedPrecondition = refusal(400, 9);

// Like the gateway of ZITADEL: false and empty fields are left out of the JSON.
const userBody = (user: ZitadelUser) => ({
  userId: user.id,
  state: user.active ? 'USER_STATE_ACTIVE' : 'USER_STATE_INACTIVE',
  human: { email: { email: user.email, ...(user.isVerified ? { isVerified: true } : {}) } },
});

interface SearchBody {
  queries: [
    { emailQuery: { emailAddress: string; method: string } },
    { organizationIdQuery: { organizationId: string } },
  ];
}

// The part of the user service v2 the adapter uses.
function zitadel(users: ZitadelUser[]) {
  const search = (body: SearchBody): AdminReply => {
    const [{ emailQuery }, { organizationIdQuery }] = body.queries;
    if (emailQuery.method !== 'TEXT_QUERY_METHOD_EQUALS_IGNORE_CASE') return refusal(400, 3);
    const result = users
      .filter((u) => u.email.toLowerCase() === emailQuery.emailAddress.toLowerCase())
      .filter((u) => u.organizationId === organizationIdQuery.organizationId)
      .map(userBody);
    return { status: 200, body: { details: {}, ...(result.length > 0 ? { result } : {}) } };
  };
  const create = (request: AdminRequest): AdminReply => {
    const body = JSON.parse(request.body) as {
      organizationId: string;
      username: string;
      human: { email: { email: string } };
    };
    if (users.some((u) => u.email === body.username)) return refusal(409, 6);
    const id = newId();
    users.push({
      id,
      organizationId: body.organizationId,
      email: body.human.email.email,
      isVerified: false,
      active: true,
      hasPassword: false,
    });
    return { status: 200, body: { id, emailCode: 'XTA6BC' } };
  };
  return (request: AdminRequest): AdminReply => {
    const { method, url } = request;
    if (url.pathname === '/v2/users') return search(JSON.parse(request.body) as SearchBody);
    if (url.pathname === '/v2/users/new') return create(request);
    const [id, action] = url.pathname.slice('/v2/users/'.length).split('/');
    const user = users.find((u) => u.id === id);
    if (!user) return notFound;
    if (action === 'invite_code') {
      return user.hasPassword ? failedPrecondition : { status: 200, body: { details: {} } };
    }
    if (action === 'deactivate' || action === 'reactivate') {
      const active = action === 'reactivate';
      if (user.active === active) return failedPrecondition;
      user.active = active;
      return { status: 200, body: { details: {} } };
    }
    if (method === 'DELETE') {
      users.splice(users.indexOf(user), 1);
      return { status: 200, body: { details: {} } };
    }
    return { status: 200, body: { details: {}, user: userBody(user) } };
  };
}

type Override = (request: AdminRequest) => AdminReply | 'mute' | undefined;

async function setup(override: { reply?: Override } = {}, timeoutMs = answeredMs) {
  const users: ZitadelUser[] = [];
  const answer = zitadel(users);
  const { origin, requests } = await startAdminServer((request) => {
    if (request.url.pathname === '/oauth/v2/token') return tokenReply();
    return override.reply?.(request) ?? answer(request);
  });
  const accounts = createZitadelIdentityAccounts({
    issuer: origin,
    clientId: 'control-interno-accounts',
    clientSecret: 'secret',
    organizationId,
    applicationName: 'Control Interno',
    timeoutMs,
  });
  const plant = (user: Partial<ZitadelUser> & { email: string }) => {
    const planted = {
      id: newId(),
      organizationId,
      isVerified: true,
      active: true,
      hasPassword: true,
      ...user,
    };
    users.push(planted);
    return planted;
  };
  return { accounts, users, plant, requests, override };
}

describeIdentityAccountsContract('ZITADEL', async () => {
  const { accounts, users, override } = await setup();
  return {
    accounts,
    activate: (subject) => {
      Object.assign(users.find((u) => u.id === subject) ?? {}, {
        isVerified: true,
        hasPassword: true,
      });
    },
    breakDown: () => {
      override.reply = () => refusal(500, 13);
    },
  };
});

describe('ZITADEL identity accounts', () => {
  const email = 'luis@itagui.gov.co';

  it('asks for a token that may call the API of the instance', async () => {
    const { accounts, requests } = await setup();

    await accounts.find({ email });

    expect(new URLSearchParams(requests[0]?.body).get('scope')).toBe(
      'openid urn:zitadel:iam:org:project:id:zitadel:aud',
    );
  });

  // Without returnCode, ZITADEL would send a third email.
  it('sends the email and a fixed name, and keeps ZITADEL from emailing on its own', async () => {
    const { accounts, requests } = await setup();

    await accounts.create(email);

    expect(JSON.parse(requests.at(-1)?.body ?? '')).toEqual({
      organizationId,
      username: email,
      human: {
        profile: { givenName: 'Usuario', familyName: 'invitado', preferredLanguage: 'es' },
        email: { email, returnCode: {} },
      },
    });
  });

  it('names the product in the email with the link', async () => {
    const { accounts, plant, requests } = await setup();
    const { id } = plant({ email, isVerified: false, hasPassword: false });

    await accounts.sendActivation(id);

    expect(JSON.parse(requests.at(-1)?.body ?? '')).toEqual({
      sendCode: { applicationName: 'Control Interno' },
    });
  });

  it('does not take a person who has a password but no verified email for activated', async () => {
    const { accounts, plant } = await setup();
    const { id } = plant({ email, isVerified: false });

    expect(await accounts.sendActivation(id)).toEqual(err('identity_unavailable'));
  });

  it('finds only accounts of its organization, whatever their capitals', async () => {
    const { accounts, plant } = await setup();
    plant({ email, organizationId: 'another' });
    expect(await accounts.find({ email })).toEqual(ok(null));

    const own = plant({ email: 'Luis@Itagui.gov.co' });
    expect(await accounts.find({ email })).toMatchObject({ value: { subject: own.id } });
  });

  it('does not choose between two accounts with the same email', async () => {
    const { accounts, plant } = await setup();
    plant({ email });
    plant({ email });

    expect(await accounts.find({ email })).toEqual(err('account_conflict'));
  });

  it('does not take another refusal for an account that already was that way', async () => {
    const { accounts, plant } = await setup({
      reply: ({ url }) => (url.pathname.endsWith('/deactivate') ? failedPrecondition : undefined),
    });
    const { id } = plant({ email });

    expect(await accounts.setEnabled(id, false)).toEqual(err('identity_unavailable'));
  });

  it.each<[string, AdminReply | 'mute']>([
    ['does not answer', 'mute'],
    ['answers something else', { status: 200, body: { user: {}, result: [{}] } }],
    ['refuses the service account', refusal(403, 7)],
  ])('answers identity_unavailable when the provider %s', async (_case, reply) => {
    const { accounts } = await setup({ reply: () => reply }, reply === 'mute' ? muteMs : undefined);

    expect(await accounts.find({ email })).toEqual(err('identity_unavailable'));
    expect(await accounts.find({ subject: 'x' })).toEqual(err('identity_unavailable'));
    expect(await accounts.create(email)).toEqual(err('identity_unavailable'));
  });
});
