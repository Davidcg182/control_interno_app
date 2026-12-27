import { newId } from '@app/kernel/id';
import { err, ok } from '@app/kernel/result';
import type { IdentityAccounts } from '../ports.ts';
import { testIssuer } from './sessions.ts';

interface StoredAccount {
  subject: string;
  email: string;
  emailVerified: boolean;
  enabled: boolean;
  hasPassword: boolean;
}

type Operation = Exclude<keyof IdentityAccounts, 'issuer'>;

// Plays the identity provider. The operations listed in control.failing answer
// identity_unavailable until cleared; activationsSent keeps the address of every link it emails.
export function createFakeIdentityAccounts() {
  const store: StoredAccount[] = [];
  const activationsSent: string[] = [];
  const control: { failing: readonly Operation[] } = { failing: [] };
  const holder = (subject: string) => store.find((a) => a.subject === subject);
  const unless = <T, R>(operation: Operation, run: () => T | R) =>
    Promise.resolve(
      control.failing.includes(operation) ? err('identity_unavailable' as const) : run(),
    );

  const plant = (account: Partial<StoredAccount> & { email: string }): StoredAccount => {
    const planted = {
      subject: newId(),
      emailVerified: false,
      enabled: true,
      hasPassword: false,
      ...account,
    };
    store.push(planted);
    return planted;
  };

  const accounts: IdentityAccounts = {
    issuer: testIssuer,
    find: (by) =>
      unless('find', () => {
        const found =
          'subject' in by ? holder(by.subject) : store.find((a) => a.email === by.email);
        if (!found) return ok(null);
        const { subject, emailVerified, enabled } = found;
        return ok({ subject, emailVerified, enabled });
      }),
    create: (email) =>
      unless('create', () => {
        if (store.some((a) => a.email === email)) return err('account_conflict' as const);
        return ok({ subject: plant({ email }).subject });
      }),
    sendActivation: (subject) =>
      unless('sendActivation', () => {
        const account = holder(subject);
        if (!account) return err('identity_unavailable' as const);
        if (account.emailVerified && account.hasPassword) return ok('already_activated' as const);
        activationsSent.push(account.email);
        return ok('sent' as const);
      }),
    setEnabled: (subject, enabled) =>
      unless('setEnabled', () => {
        const account = holder(subject);
        if (!account) return err('identity_unavailable' as const);
        account.enabled = enabled;
        return ok(undefined);
      }),
    remove: (subject) =>
      unless('remove', () => {
        const index = store.findIndex((a) => a.subject === subject);
        if (index >= 0) store.splice(index, 1);
        return ok(undefined);
      }),
  };

  return {
    accounts,
    store,
    activationsSent,
    control,
    plant,
    activate: (subject: string) => {
      const account = holder(subject);
      if (!account) throw new Error(`No account ${subject}`);
      Object.assign(account, { emailVerified: true, hasPassword: true });
    },
    breakDown: () => {
      control.failing = ['find', 'create', 'sendActivation', 'setEnabled', 'remove'];
    },
  };
}

export type FakeIdentityAccounts = ReturnType<typeof createFakeIdentityAccounts>;
