import { createDatabase, type Database } from '@app/database/client';
import {
  auditRegulationsOf,
  composeAudits,
  composePlatform,
  composeRegulationSearch,
  composeReminders,
  type MailSetup,
  noEmbeddingModel,
  noMail,
  smtpMail,
} from '../src/composition-root.ts';
import { loadMailConfig } from '../src/config.ts';

// Run by hand until the deployment, then by Cloud Scheduler → Cloud Run Job (D0-5); never a loop
// inside the API. Exit code 1 when an email failed: the next run retries it.
export async function runSendReminders(deps: {
  db: Database;
  mail: MailSetup;
  today?: () => string;
}): Promise<{ exitCode: number; lines: string[] }> {
  const { db, mail, today } = deps;
  // Reading audits only checks who may still see them: that part sends nothing.
  const audits = composeAudits(
    db,
    composePlatform(db, noMail),
    auditRegulationsOf(composeRegulationSearch(db, noEmbeddingModel)),
  );
  const reminders = composeReminders(db, audits, mail, today);
  const { sent, failed, skipped } = await reminders.sendReminderEmails();
  return {
    exitCode: failed > 0 ? 1 : 0,
    lines: [
      `Reminder emails: sent ${String(sent)}, failed ${String(failed)}, skipped ${String(skipped)}`,
    ],
  };
}

if (import.meta.main) {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('Missing DATABASE_URL (see .env.example)');
  const mail = smtpMail(loadMailConfig(process.env));
  const { db, close } = createDatabase(url, { maxConnections: 1 });
  try {
    const outcome = await runSendReminders({ db, mail });
    for (const line of outcome.lines) console.log(line);
    process.exitCode = outcome.exitCode;
  } finally {
    await close();
  }
}
