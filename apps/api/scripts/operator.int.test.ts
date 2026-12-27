import { ownerPool, runtimeDatabase } from '@app/database/testing';
import { newId } from '@app/kernel/id';
import { operatorEntityId } from '@app/platform/application';
import {
  createFakeIdentityAccounts,
  createFakeMailer,
  testMailContext,
} from '@app/platform/application/testing';
import { afterAll, describe, expect, it } from 'vitest';
import { runOperator } from './operator.ts';

const { db, close } = runtimeDatabase();
const owner = ownerPool();
const fake = createFakeMailer();
const identity = createFakeIdentityAccounts();
const mail = { mailer: fake.mailer, appUrl: testMailContext.appUrl };

afterAll(async () => {
  await close();
  await owner.end();
});

const run = (...argv: string[]) => runOperator(argv, { db, mail, accounts: identity.accounts });
const freshEmail = () => `operador-${newId()}@plataforma.test`;
const invite = (email: string) => run('invite', '--email', email, '--name', 'Olga Operadora');

const usersOf = async (email: string) => {
  const { rows } = await owner.query<{ entity_id: string; status: string; role: string }>(
    `select u.entity_id, u.status, r.name as role
       from users u join user_roles ur on ur.user_id = u.id join roles r on r.id = ur.role_id
      where u.email = $1`,
    [email],
  );
  return rows;
};

describe('pnpm operator:invite', () => {
  it('invites into one internal entity, however many operators are invited (CA1)', async () => {
    const [first, second] = [freshEmail(), freshEmail()];

    const outcomes = await Promise.all([invite(first.toUpperCase()), invite(second)]);

    expect(outcomes.map((o) => o.exitCode)).toEqual([0, 0]);
    expect(outcomes[0].lines).toContain('Email: sent');
    for (const email of [first, second]) {
      expect(await usersOf(email)).toEqual([
        { entity_id: operatorEntityId, status: 'invited', role: 'Operador' },
      ]);
      expect(fake.sent.filter((sent) => sent.to === email)).toHaveLength(1);
    }
    const { rows } = await owner.query(
      `select e.name, r.name as role from entities e join roles r on r.entity_id = e.entity_id
        where e.entity_id = $1`,
      [operatorEntityId],
    );
    expect(rows).toEqual([{ name: 'Plataforma', role: 'Operador' }]);
  });

  it('exits 1 when the email fails, keeps the invitation and sends it when repeated', async () => {
    const email = freshEmail();
    fake.control.failing = 'mail_unavailable';
    const failed = await invite(email);
    fake.control.failing = null;

    const repeated = await invite(email);
    const tooSoon = await invite(email);

    expect(failed.exitCode).toBe(1);
    expect(failed.lines).toContain('Email: failed (the invitation is kept: repeat the command)');
    expect(repeated.exitCode).toBe(0);
    expect(tooSoon).toEqual({ exitCode: 1, lines: ['Rejected: resend_too_soon'] });
    expect(await usersOf(email)).toHaveLength(1);
  });
});

describe('pnpm operator:disable', () => {
  it('disables the operator, whose email stays taken', async () => {
    const email = freshEmail();
    await invite(email);

    expect((await run('disable', '--email', email)).exitCode).toBe(0);

    expect(await usersOf(email)).toMatchObject([{ status: 'disabled' }]);
    expect(identity.store.find((a) => a.email === email)?.enabled).toBe(false);
    const again = await invite(email);
    expect(again.exitCode).toBe(1);
    expect(again.lines[0]).toMatch(/^Rejected: email_already_registered \(since \d{4}-/);
  });

  it('exits 1 when the provider is down, with the operator disabled, until it is repeated', async () => {
    const email = freshEmail();
    await invite(email);
    identity.breakDown();
    const failed = await run('disable', '--email', email);
    identity.control.failing = [];

    expect(failed).toEqual({
      exitCode: 1,
      lines: [
        'Operator disabled: their session ends on its next request',
        'Account: still enabled at the identity provider (repeat the command)',
      ],
    });
    expect(await usersOf(email)).toMatchObject([{ status: 'disabled' }]);
    expect((await run('disable', '--email', email)).exitCode).toBe(0);
    expect(identity.store.find((a) => a.email === email)?.enabled).toBe(false);
  });

  it('rejects an email that is not an operator', async () => {
    expect(await run('disable', '--email', freshEmail())).toEqual({
      exitCode: 1,
      lines: ['Rejected: unknown_operator'],
    });
  });
});

it.each([
  ['no command', []],
  ['an unknown command', ['remove', '--email', 'a@b.co']],
  ['invite without a name', ['invite', '--email', 'a@b.co']],
  ['disable without an email', ['disable']],
])('answers usage with %s', async (_case, argv) => {
  expect((await run(...argv)).exitCode).toBe(2);
});
