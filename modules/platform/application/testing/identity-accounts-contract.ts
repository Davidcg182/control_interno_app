import { newId } from '@app/kernel/id';
import { err, ok } from '@app/kernel/result';
import { describe, expect, it } from 'vitest';
import type { IdentityAccounts } from '../ports.ts';

export interface IdentityAccountsContractSetup {
  accounts: IdentityAccounts;
  // The person opens the link: their email is verified and they set a password.
  activate: (subject: string) => void;
  breakDown: () => void;
}

// Runs against the fake and against both adapters, so they keep the promises ensureAccount and
// closeAccount rely on.
export function describeIdentityAccountsContract(
  name: string,
  setup: () => IdentityAccountsContractSetup | Promise<IdentityAccountsContractSetup>,
): void {
  const email = () => `${newId()}@itagui.gov.co`;
  const created = async (accounts: IdentityAccounts, address = email()) => {
    const result = await accounts.create(address);
    if (!result.ok) throw new Error(result.error);
    return result.value.subject;
  };

  describe(`IdentityAccounts contract (${name})`, () => {
    it('finds a new account by its email and by its subject, enabled and not verified', async () => {
      const { accounts } = await setup();
      const address = email();
      const subject = await created(accounts, address);

      const account = ok({ subject, emailVerified: false, enabled: true });
      expect(await accounts.find({ email: address })).toEqual(account);
      expect(await accounts.find({ subject })).toEqual(account);
    });

    it('finds nothing where there is no account', async () => {
      const { accounts } = await setup();

      expect(await accounts.find({ email: email() })).toEqual(ok(null));
      expect(await accounts.find({ subject: newId() })).toEqual(ok(null));
    });

    it('refuses a second account with the same email', async () => {
      const { accounts } = await setup();
      const address = email();
      await created(accounts, address);

      expect(await accounts.create(address)).toEqual(err('account_conflict'));
    });

    it('sends the activation link as often as asked, until the person has a password', async () => {
      const { accounts, activate } = await setup();
      const subject = await created(accounts);

      expect(await accounts.sendActivation(subject)).toEqual(ok('sent'));
      expect(await accounts.sendActivation(subject)).toEqual(ok('sent'));
      activate(subject);

      expect(await accounts.sendActivation(subject)).toEqual(ok('already_activated'));
      expect(await accounts.find({ subject })).toEqual(
        ok({ subject, emailVerified: true, enabled: true }),
      );
    });

    it('disables and enables an account, also when it already was', async () => {
      const { accounts } = await setup();
      const subject = await created(accounts);

      for (const enabled of [false, false, true, true]) {
        expect(await accounts.setEnabled(subject, enabled)).toEqual(ok(undefined));
        expect(await accounts.find({ subject })).toMatchObject({ value: { enabled } });
      }
    });

    it('removes an account, also when it is gone, and frees its email', async () => {
      const { accounts } = await setup();
      const address = email();
      const subject = await created(accounts, address);

      expect(await accounts.remove(subject)).toEqual(ok(undefined));
      expect(await accounts.remove(subject)).toEqual(ok(undefined));

      expect(await accounts.find({ subject })).toEqual(ok(null));
      expect(await created(accounts, address)).not.toBe(subject);
    });

    it('answers identity_unavailable to everything while the provider is down', async () => {
      const { accounts, breakDown } = await setup();
      const subject = await created(accounts);
      breakDown();

      expect([
        await accounts.find({ subject }),
        await accounts.find({ email: email() }),
        await accounts.create(email()),
        await accounts.sendActivation(subject),
        await accounts.setEnabled(subject, false),
        await accounts.remove(subject),
      ]).toEqual(Array(6).fill(err('identity_unavailable')));
    });
  });
}
