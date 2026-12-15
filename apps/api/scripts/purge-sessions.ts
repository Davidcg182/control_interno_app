import { createDatabase } from '@app/database/client';
import { composePlatform, noMail } from '../src/composition-root.ts';

// Run by Cloud Scheduler → Cloud Run Job in the cloud (D0-5); never a loop inside the API.
const url = process.env.DATABASE_URL;
if (!url) throw new Error('Missing environment variable DATABASE_URL (see .env.example)');
const { db, close } = createDatabase(url, { maxConnections: 1 });
try {
  const purged = await composePlatform(db, noMail).purgeExpiredSessions();
  console.log(`Expired sessions purged: ${String(purged)}`);
} finally {
  await close();
}
