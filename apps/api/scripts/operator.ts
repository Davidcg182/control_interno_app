import { parseArgs } from 'node:util';
import { createDatabase, type Database } from '@app/database/client';
import type { IdentityAccounts } from '@app/platform/application';
import {
  composePlatform,
  identityAccountsOf,
  type MailSetup,
  smtpMail,
} from '../src/composition-root.ts';
import { loadIdentityAdminConfig, loadMailConfig } from '../src/config.ts';

type Platform = ReturnType<typeof composePlatform>;
interface Outcome {
  exitCode: number;
  lines: string[];
}

const usage: Outcome = {
  exitCode: 2,
  lines: [
    'Usage: pnpm operator:invite --email <email> --name "<name>"',
    '       pnpm operator:disable --email <email>',
  ],
};

const options = { email: { type: 'string' }, name: { type: 'string' } } as const;

const rejected = (reason: string): Outcome => ({ exitCode: 1, lines: [`Rejected: ${reason}`] });

async function invite(platform: Platform, email: string, name: string): Promise<Outcome> {
  const invited = await platform.inviteOperator({ email, name });
  if (!invited.ok) {
    if (invited.error !== 'email_already_registered') return rejected(invited.error);
    return rejected(`${invited.error} (since ${invited.registeredSince.toISOString()})`);
  }
  const { userId, emailStatus } = invited.value;
  const sent = emailStatus === 'sent';
  return {
    exitCode: sent ? 0 : 1,
    lines: [
      `Operator ${userId} invited for seven days`,
      sent ? 'Email: sent' : 'Email: failed (the invitation is kept: repeat the command)',
      'Another email brings the link to create the password; with it they get in.',
    ],
  };
}

async function disable(platform: Platform, email: string): Promise<Outcome> {
  const disabled = await platform.disableOperator({ email });
  if (!disabled.ok) return rejected(disabled.error);
  const closed = disabled.value.account === 'synced';
  return {
    exitCode: closed ? 0 : 1,
    lines: [
      'Operator disabled: their session ends on its next request',
      closed
        ? 'Account: disabled at the identity provider'
        : 'Account: still enabled at the identity provider (repeat the command)',
    ],
  };
}

// Exit codes: 0 done, 1 rejected by a rule or something outside failed (repeat it), 2 wrong arguments.
export async function runOperator(
  argv: readonly string[],
  deps: { db: Database; mail: MailSetup; accounts: IdentityAccounts },
): Promise<Outcome> {
  const { values, positionals } = parseArgs({
    args: [...argv],
    options,
    strict: true,
    allowPositionals: true,
  });
  const { email, name } = values;
  const [command] = positionals;
  const platform = composePlatform(deps.db, deps.mail, deps.accounts);
  if (command === 'invite' && email && name) return invite(platform, email, name);
  if (command === 'disable' && email) return disable(platform, email);
  return usage;
}

if (import.meta.main) {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('Missing DATABASE_URL (see .env.example)');
  const mail = smtpMail(loadMailConfig(process.env));
  const accounts = identityAccountsOf(loadIdentityAdminConfig(process.env));
  const { db, close } = createDatabase(url, { maxConnections: 1 });
  try {
    const outcome = await runOperator(process.argv.slice(2), { db, mail, accounts });
    for (const line of outcome.lines) console.log(line);
    process.exitCode = outcome.exitCode;
  } finally {
    await close();
  }
}
