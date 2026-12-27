import { err, ok } from '@app/kernel/result';
import { z } from 'zod';
import type { IdentityAccounts } from '../application/index.ts';
import { invitationLifetimeDays } from '../domain/invitation.ts';
import { createIdentityAdminClient, fixedName, succeeded } from './identity-admin-client.ts';

export interface KeycloakIdentityAccountsOptions {
  // <origin>/realms/<realm>
  issuer: string;
  clientId: string;
  clientSecret: string;
  timeoutMs: number;
}

const userSchema = z.object({
  id: z.string().min(1),
  emailVerified: z.boolean(),
  enabled: z.boolean(),
});
const credentialsSchema = z.array(z.object({ type: z.string() }));

const linkLifetimeSeconds = invitationLifetimeDays * 24 * 60 * 60;

const unavailable = err('identity_unavailable');

export function createKeycloakIdentityAccounts(
  options: KeycloakIdentityAccountsOptions,
): IdentityAccounts {
  const { issuer, clientId, clientSecret, timeoutMs } = options;
  const client = createIdentityAdminClient({
    tokenUrl: `${issuer}/protocol/openid-connect/token`,
    clientId,
    clientSecret,
    timeoutMs,
  });
  const users = `${issuer.replace(/\/realms\/([^/]+)$/, '/admin/realms/$1')}/users`;
  const userUrl = (subject: string) => `${users}/${encodeURIComponent(subject)}`;

  const readUsers = async (url: string) => {
    const response = await client.request('GET', url);
    if (response?.status === 404) return ok(null);
    // One user by id, a list by email.
    const found = z.array(userSchema).safeParse([response?.body].flat());
    if (!succeeded(response) || !found.success) return unavailable;
    const [user, another] = found.data;
    if (another) return err('account_conflict');
    if (!user) return ok(null);
    const { id: subject, emailVerified, enabled } = user;
    return ok({ subject, emailVerified, enabled });
  };

  return {
    issuer,
    find: (by) =>
      readUsers(
        'subject' in by
          ? userUrl(by.subject)
          : `${users}?${new URLSearchParams({ email: by.email, exact: 'true' }).toString()}`,
      ),
    create: async (email) => {
      const response = await client.request('POST', users, {
        username: email,
        email,
        firstName: fixedName.given,
        lastName: fixedName.family,
        enabled: true,
        emailVerified: false,
      });
      if (response?.status === 409) return err('account_conflict');
      const subject = response?.location?.split('/').at(-1);
      return succeeded(response) && subject ? ok({ subject }) : unavailable;
    },
    sendActivation: async (subject) => {
      const account = await readUsers(userUrl(subject));
      if (!account.ok || !account.value) return unavailable;
      const response = await client.request('GET', `${userUrl(subject)}/credentials`);
      const credentials = credentialsSchema.safeParse(response?.body);
      if (!succeeded(response) || !credentials.success) return unavailable;
      const hasPassword = credentials.data.some(({ type }) => type === 'password');
      if (account.value.emailVerified && hasPassword) return ok('already_activated');
      const sent = await client.request(
        'PUT',
        `${userUrl(subject)}/execute-actions-email?lifespan=${String(linkLifetimeSeconds)}`,
        ['VERIFY_EMAIL', 'UPDATE_PASSWORD'],
      );
      return succeeded(sent) ? ok('sent') : unavailable;
    },
    setEnabled: async (subject, enabled) =>
      succeeded(await client.request('PUT', userUrl(subject), { enabled }))
        ? ok(undefined)
        : unavailable,
    remove: async (subject) => {
      const response = await client.request('DELETE', userUrl(subject));
      return succeeded(response) || response?.status === 404 ? ok(undefined) : unavailable;
    },
  };
}
