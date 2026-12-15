import { err, ok } from '@app/kernel/result';
import type { MailFailure } from '../../domain/email-delivery.ts';
import type { Mailer, OutgoingEmail } from '../ports.ts';

// Keeps every email it accepts; failing makes the next sends answer that error until cleared.
export function createFakeMailer() {
  const sent: OutgoingEmail[] = [];
  const control: { failing: MailFailure | null } = { failing: null };
  const mailer: Mailer = {
    send: (email) => {
      if (control.failing) return Promise.resolve(err(control.failing));
      sent.push(email);
      return Promise.resolve(ok(undefined));
    },
  };
  return { mailer, sent, control };
}

export type FakeMailer = ReturnType<typeof createFakeMailer>;
