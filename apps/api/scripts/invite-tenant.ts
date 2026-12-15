import { parseArgs } from 'node:util';
import { createDatabase, type Database } from '@app/database/client';
import { composePlatform, type MailSetup, smtpMail } from '../src/composition-root.ts';
import { loadMailConfig } from '../src/config.ts';

const usage = [
  'pnpm tenant:invite (--entity-name "<name>" | --entity <uuid>) --email <email> --name "<name>"',
  'pnpm tenant:invite --resend --entity <uuid> --email <email>',
].join('\n       ');

const options = {
  'entity-name': { type: 'string' },
  entity: { type: 'string' },
  email: { type: 'string' },
  name: { type: 'string' },
  resend: { type: 'boolean' },
} as const;

const emailLine = (status: string) =>
  status === 'failed'
    ? 'Email: failed (the invitation is kept: repeat with --resend)'
    : `Email: ${status}`;

// Exit codes: 0 invited and emailed, 1 rejected by a rule or the email failed, 2 wrong arguments.
export async function runInviteTenant(
  argv: readonly string[],
  deps: { db: Database; mail: MailSetup },
): Promise<{ exitCode: number; lines: string[] }> {
  const { values } = parseArgs({ args: [...argv], options, strict: true });
  const { email, name, entity: entityId, 'entity-name': entityName, resend } = values;
  const wellFormed = resend
    ? Boolean(email && entityId && !entityName && !name)
    : Boolean(email && name && !entityId !== !entityName);
  if (!wellFormed || !email) return { exitCode: 2, lines: [`Usage: ${usage}`] };
  const platform = composePlatform(deps.db, deps.mail);
  if (resend) {
    const resent = await platform.resendHeadInvitation({ entityId: String(entityId), email });
    if (!resent.ok) return { exitCode: 1, lines: [`Rejected: ${resent.error}`] };
    const { userId, emailStatus } = resent.value;
    return {
      exitCode: emailStatus === 'sent' ? 0 : 1,
      lines: [`Invitation ${userId} renewed for seven days`, emailLine(emailStatus)],
    };
  }
  const result = entityName
    ? await platform.inviteTenant({ entityName, email, name: String(name) })
    : await platform.inviteHead({ entityId: String(entityId), email, name: String(name) });
  if (!result.ok) {
    const since =
      result.error === 'email_already_registered'
        ? ` (since ${result.registeredSince.toISOString()})`
        : '';
    return { exitCode: 1, lines: [`Rejected: ${result.error}${since}`] };
  }
  const { entityId: id, userId, emailStatus } = result.value;
  return {
    exitCode: emailStatus === 'sent' ? 0 : 1,
    lines: [
      `Entity ${id}: invitation for the head of control ${userId}`,
      emailLine(emailStatus),
      'They get in the first time they sign in with that verified email.',
    ],
  };
}

if (import.meta.main) {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('Missing DATABASE_URL (see .env.example)');
  const mail = smtpMail(loadMailConfig(process.env));
  const { db, close } = createDatabase(url, { maxConnections: 1 });
  try {
    const outcome = await runInviteTenant(process.argv.slice(2), { db, mail });
    for (const line of outcome.lines) console.log(line);
    process.exitCode = outcome.exitCode;
  } finally {
    await close();
  }
}
