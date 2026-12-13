import { parseArgs } from 'node:util';
import { createDatabase, type Database } from '@app/database/client';
import { composePlatform } from '../src/composition-root.ts';

const usage =
  'pnpm tenant:invite (--entity-name "<name>" | --entity <uuid>) --email <email> --name "<name>"';

const options = {
  'entity-name': { type: 'string' },
  entity: { type: 'string' },
  email: { type: 'string' },
  name: { type: 'string' },
} as const;

// Exit codes: 0 invited, 1 rejected by a rule, 2 wrong arguments.
export async function runInviteTenant(
  argv: readonly string[],
  deps: { db: Database },
): Promise<{ exitCode: number; lines: string[] }> {
  const { values } = parseArgs({ args: [...argv], options, strict: true });
  const { email, name, entity: entityId, 'entity-name': entityName } = values;
  if (!email || !name || !entityId === !entityName) {
    return { exitCode: 2, lines: [`Usage: ${usage}`] };
  }
  const platform = composePlatform(deps.db);
  const result = entityName
    ? await platform.inviteTenant({ entityName, email, name })
    : await platform.inviteHead({ entityId: String(entityId), email, name });
  if (!result.ok) {
    const since =
      result.error === 'email_already_registered'
        ? ` (since ${result.registeredSince.toISOString()})`
        : '';
    return { exitCode: 1, lines: [`Rejected: ${result.error}${since}`] };
  }
  return {
    exitCode: 0,
    lines: [
      `Entity ${result.value.entityId}: invitation for the head of control ${result.value.userId}`,
      'They get in the first time they sign in with that verified email.',
    ],
  };
}

if (import.meta.main) {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('Missing DATABASE_URL (see .env.example)');
  const { db, close } = createDatabase(url, { maxConnections: 1 });
  try {
    const outcome = await runInviteTenant(process.argv.slice(2), { db });
    for (const line of outcome.lines) console.log(line);
    process.exitCode = outcome.exitCode;
  } finally {
    await close();
  }
}
