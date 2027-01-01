import { describe, expect, it } from 'vitest';
import { createIdentityAdminClient } from './identity-admin-client.ts';
import {
  type AdminReply,
  answeredMs,
  muteMs,
  startAdminServer,
  tokenReply,
} from './testing/fake-admin-server.ts';

const clientId = 'control-interno-accounts';
const clientSecret = 'se:cret/+value';

type Answer = AdminReply | 'mute';

async function setup(options: {
  token?: (attempt: number) => Answer;
  users?: (authorization: string | undefined) => Answer;
  timeoutMs?: number;
}) {
  let issued = 0;
  const token = options.token ?? ((attempt: number) => tokenReply(`token-${String(attempt)}`));
  const users = options.users ?? (() => ({ status: 200, body: { id: '1' } }));
  const { origin, requests } = await startAdminServer((request) => {
    if (request.url.pathname === '/token') return token((issued += 1));
    if (request.url.pathname === '/elsewhere') return { status: 200, body: { stolen: true } };
    return users(request.headers.authorization);
  });
  const client = createIdentityAdminClient({
    tokenUrl: `${origin}/token`,
    clientId,
    clientSecret,
    scope: 'openid',
    timeoutMs: options.timeoutMs ?? answeredMs,
  });
  const called = (path: string) => requests.filter((r) => r.url.pathname === path);
  return { client, users: `${origin}/users`, called };
}

describe('identity admin client', () => {
  it('asks for a token with its own credentials and calls with it', async () => {
    const { client, users, called } = await setup({});

    const response = await client.request('POST', users, { a: 1 });

    expect(response).toEqual({ status: 200, body: { id: '1' }, location: null });
    const [token] = called('/token');
    const credentials = Buffer.from(
      `${encodeURIComponent(clientId)}:${encodeURIComponent(clientSecret)}`,
    ).toString('base64');
    expect(token?.headers.authorization).toBe(`Basic ${credentials}`);
    expect(token?.body).toBe('grant_type=client_credentials&scope=openid');
    const [call] = called('/users');
    expect([call?.headers.authorization, call?.headers['content-type'], call?.body]).toEqual([
      'Bearer token-1',
      'application/json',
      '{"a":1}',
    ]);
  });

  it('reuses the token until 30 seconds before it expires', async () => {
    const lasting = await setup({});
    await lasting.client.request('GET', lasting.users);
    await lasting.client.request('GET', lasting.users);
    expect(lasting.called('/token')).toHaveLength(1);

    const expiring = await setup({ token: () => tokenReply('short', 30) });
    await expiring.client.request('GET', expiring.users);
    await expiring.client.request('GET', expiring.users);
    expect(expiring.called('/token')).toHaveLength(2);
  });

  it('renews a rejected token once and repeats the call', async () => {
    const { client, users, called } = await setup({
      users: (authorization) => ({ status: authorization === 'Bearer token-1' ? 401 : 200 }),
    });

    expect((await client.request('GET', users))?.status).toBe(200);
    expect(called('/token')).toHaveLength(2);
  });

  it('gives up when the renewed token is rejected too', async () => {
    const { client, users, called } = await setup({ users: () => ({ status: 401 }) });

    expect((await client.request('GET', users))?.status).toBe(401);
    expect(called('/users')).toHaveLength(2);
  });

  it.each<[string, Parameters<typeof setup>[0]]>([
    ['the call is never answered', { users: () => 'mute', timeoutMs: muteMs }],
    ['the token is never answered', { token: () => 'mute', timeoutMs: muteMs }],
    ['the token is refused', { token: () => ({ status: 401, body: { error: 'invalid_client' } }) }],
    ['the token answer has no token', { token: () => ({ status: 200, body: { ok: true } }) }],
    [
      'the call is redirected',
      { users: () => ({ status: 302, headers: { location: '/elsewhere' } }) },
    ],
  ])('answers null when %s', async (_case, options) => {
    const { client, users, called } = await setup(options);

    expect(await client.request('GET', users)).toBeNull();
    expect(called('/elsewhere')).toEqual([]);
  });

  it('answers null when nobody listens', async () => {
    const client = createIdentityAdminClient({
      tokenUrl: 'http://127.0.0.1:1/token',
      clientId,
      clientSecret,
      timeoutMs: answeredMs,
    });

    expect(await client.request('GET', 'http://127.0.0.1:1/users')).toBeNull();
  });
});
