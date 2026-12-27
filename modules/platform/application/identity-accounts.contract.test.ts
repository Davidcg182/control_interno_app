import { createFakeIdentityAccounts } from './testing/fake-identity-accounts.ts';
import { describeIdentityAccountsContract } from './testing/identity-accounts-contract.ts';

describeIdentityAccountsContract('in-memory fake', () => {
  const fake = createFakeIdentityAccounts();
  return { accounts: fake.accounts, activate: fake.activate, breakDown: fake.breakDown };
});
