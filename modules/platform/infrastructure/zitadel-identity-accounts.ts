import { err, ok, type Result } from '@app/kernel/result';
import { z } from 'zod';
import type { IdentityAccount, IdentityAccounts } from '../application/index.ts';
import {
  createIdentityAdminClient,
  fixedName,
  type IdentityAdminResponse,
  succeeded,
} from './identity-admin-client.ts';

export interface ZitadelIdentityAccountsOptions {
  // Bare origin of the instance.
  issuer: string;
  clientId: string;
  clientSecret: string;
  organizationId: string;
  // Named in the email with the link.
  applicationName: string;
  timeoutMs: number;
}

// ZITADEL leaves false and empty fields out of its JSON.
const userSchema = z.object({
  userId: z.string().min(1),
  state: z.string(),
  human: z.object({ email: z.object({ isVerified: z.boolean().default(false) }) }),
});
const byIdSchema = z.object({ user: userSchema });
const searchSchema = z.object({ result: z.array(userSchema).default([]) });
const createdSchema = z.object({ id: z.string().min(1) });
const preconditionSchema = z.object({ code: z.literal(9) });

const unavailable = err('identity_unavailable');
const isPrecondition = (response: IdentityAdminResponse | null) =>
  response?.status === 400 && preconditionSchema.safeParse(response.body).success;

const accountOf = (user: z.infer<typeof userSchema>): IdentityAccount => ({
  subject: user.userId,
  emailVerified: user.human.email.isVerified,
  enabled: user.state !== 'USER_STATE_INACTIVE',
});

export function createZitadelIdentityAccounts(
  options: ZitadelIdentityAccountsOptions,
): IdentityAccounts {
  const { issuer, clientId, clientSecret, organizationId, applicationName, timeoutMs } = options;
  const client = createIdentityAdminClient({
    tokenUrl: `${issuer}/oauth/v2/token`,
    clientId,
    clientSecret,
    scope: 'openid urn:zitadel:iam:org:project:id:zitadel:aud',
    timeoutMs,
  });
  const users = `${issuer}/v2/users`;
  const userUrl = (subject: string) => `${users}/${encodeURIComponent(subject)}`;

  const findBySubject = async (
    subject: string,
  ): Promise<Result<IdentityAccount | null, 'identity_unavailable'>> => {
    const response = await client.request('GET', userUrl(subject));
    if (response?.status === 404) return ok(null);
    const found = byIdSchema.safeParse(response?.body);
    if (!succeeded(response) || !found.success) return unavailable;
    return ok(accountOf(found.data.user));
  };

  const findByEmail = async (email: string) => {
    const response = await client.request('POST', users, {
      queries: [
        { emailQuery: { emailAddress: email, method: 'TEXT_QUERY_METHOD_EQUALS_IGNORE_CASE' } },
        { organizationIdQuery: { organizationId } },
      ],
    });
    const found = searchSchema.safeParse(response?.body);
    if (!succeeded(response) || !found.success) return unavailable;
    const [user, another] = found.data.result;
    if (another) return err('account_conflict');
    return ok(user ? accountOf(user) : null);
  };

  return {
    issuer,
    find: (by) => ('subject' in by ? findBySubject(by.subject) : findByEmail(by.email)),
    create: async (email) => {
      const response = await client.request('POST', `${users}/new`, {
        organizationId,
        username: email,
        human: {
          profile: {
            givenName: fixedName.given,
            familyName: fixedName.family,
            preferredLanguage: 'es',
          },
          // Discarded: without it ZITADEL sends a verification email besides the invitation.
          email: { email, returnCode: {} },
        },
      });
      if (response?.status === 409) return err('account_conflict');
      const created = createdSchema.safeParse(response?.body);
      if (!succeeded(response) || !created.success) return unavailable;
      return ok({ subject: created.data.id });
    },
    // Each new code voids the previous one. A person who can already sign in gets a refusal shared
    // with other causes, so the account itself settles it.
    sendActivation: async (subject) => {
      const response = await client.request('POST', `${userUrl(subject)}/invite_code`, {
        sendCode: { applicationName },
      });
      if (succeeded(response)) return ok('sent');
      if (!isPrecondition(response)) return unavailable;
      const account = await findBySubject(subject);
      return account.ok && account.value?.emailVerified ? ok('already_activated') : unavailable;
    },
    setEnabled: async (subject, enabled) => {
      const action = enabled ? 'reactivate' : 'deactivate';
      const response = await client.request('POST', `${userUrl(subject)}/${action}`, {});
      if (succeeded(response)) return ok(undefined);
      if (!isPrecondition(response)) return unavailable;
      const account = await findBySubject(subject);
      return account.ok && account.value?.enabled === enabled ? ok(undefined) : unavailable;
    },
    remove: async (subject) => {
      const response = await client.request('DELETE', userUrl(subject));
      return succeeded(response) || response?.status === 404 ? ok(undefined) : unavailable;
    },
  };
}
