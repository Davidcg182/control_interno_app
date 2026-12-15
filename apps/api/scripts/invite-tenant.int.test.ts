import { ownerPool, runtimeDatabase } from '@app/database/testing';
import { newId } from '@app/kernel/id';
import { createFakeMailer, testMailContext } from '@app/platform/application/testing';
import { afterAll, describe, expect, it } from 'vitest';
import { runInviteTenant } from './invite-tenant.ts';

const { db, close } = runtimeDatabase();
const owner = ownerPool();

afterAll(async () => {
  await close();
  await owner.end();
});

const fake = createFakeMailer();
const mail = { mailer: fake.mailer, appUrl: testMailContext.appUrl };
const freshEmail = () => `jefe-${newId()}@itagui.gov.co`;
const invite = (argv: string[]) => runInviteTenant(argv, { db, mail });
const deliveriesOf = async (email: string) => {
  const { rows } = await owner.query<{ status: string }>(
    `select d.status from email_deliveries d join users u on u.id = d.user_id
      where u.email = $1 order by d.created_at`,
    [email],
  );
  return rows.map((row) => row.status);
};
const newTenant = (entityName: string, email: string) =>
  invite(['--entity-name', entityName, '--email', email, '--name', 'Ana Jefa']);

const usersOf = async (email: string) => {
  const { rows } = await owner.query<{ entity_id: string; status: string; role: string }>(
    `select u.entity_id, u.status, r.name as role
       from users u join user_roles ur on ur.user_id = u.id join roles r on r.id = ur.role_id
      where u.email = $1`,
    [email],
  );
  return rows;
};
const entitiesNamed = async (name: string) =>
  (await owner.query('select name from entities where name = $1', [name])).rowCount;

describe('pnpm tenant:invite', () => {
  it('creates the entity with its roles and invites its first head of control (CA1)', async () => {
    const email = freshEmail();
    const name = `Alcaldía ${newId()}`;

    const outcome = await newTenant(name, email.toUpperCase());

    expect(outcome.exitCode).toBe(0);
    const [head, ...others] = await usersOf(email);
    expect(others).toEqual([]);
    expect(head).toMatchObject({ status: 'invited', role: 'Jefe de Control' });
    expect(outcome.lines.join('\n')).toContain(head?.entity_id);
    const roles = await owner.query('select name from roles where entity_id = $1', [
      head?.entity_id,
    ]);
    expect(roles.rowCount).toBe(3);
    expect(outcome.lines).toContain('Email: sent');
    expect(fake.sent.filter((sent) => sent.to === email)).toHaveLength(1);
    expect(await deliveriesOf(email)).toEqual(['sent']);
  });

  it('keeps the invitation when the email fails, exits 1 and resends it with --resend', async () => {
    const email = freshEmail();
    fake.control.failing = 'mail_unavailable';
    const failed = await newTenant(`Alcaldía ${newId()}`, email);
    fake.control.failing = null;
    const [head] = await usersOf(email);
    const resend = (target: string) =>
      invite(['--resend', '--entity', String(head?.entity_id), '--email', target]);

    const resent = await resend(email);
    const tooSoon = await resend(email);

    expect(failed.exitCode).toBe(1);
    expect(failed.lines).toContain('Email: failed (the invitation is kept: repeat with --resend)');
    expect(head).toMatchObject({ status: 'invited' });
    expect(resent.exitCode).toBe(0);
    expect(resent.lines).toContain('Email: sent');
    expect(await deliveriesOf(email)).toEqual(['expired', 'sent']);
    expect(tooSoon).toEqual({ exitCode: 1, lines: ['Rejected: resend_too_soon'] });
    expect((await resend(freshEmail())).lines).toEqual(['Rejected: not_found']);
  });

  it('creates nothing when the email is repeated, saying since when it is registered', async () => {
    const email = freshEmail();
    const name = `Alcaldía ${newId()}`;
    await newTenant(name, email);

    const repeated = await newTenant(name, email);

    expect(repeated.exitCode).toBe(1);
    expect(repeated.lines[0]).toMatch(/email_already_registered.*\d{4}-\d{2}-\d{2}/);
    expect(await entitiesNamed(name)).toBe(1);
  });

  it('invites another head into an existing entity, up to two', async () => {
    const first = freshEmail();
    await newTenant(`Alcaldía ${newId()}`, first);
    const [head] = await usersOf(first);
    const another = (email: string) =>
      invite(['--entity', String(head?.entity_id), '--email', email, '--name', 'Luis Jefe']);
    const second = freshEmail();

    expect((await another(second)).exitCode).toBe(0);
    const third = await another(freshEmail());

    expect(await usersOf(second)).toMatchObject([
      { entity_id: head?.entity_id, role: 'Jefe de Control' },
    ]);
    expect(third).toEqual({ exitCode: 1, lines: ['Rejected: admin_limit_reached'] });
  });

  it.each([
    ['neither --entity nor --entity-name', []],
    ['both of them', ['--entity', newId(), '--entity-name', 'Alcaldía']],
    ['--resend without --entity', ['--resend', '--entity-name', 'Alcaldía']],
  ])('answers usage with %s', async (_case, target) => {
    const email = freshEmail();

    const outcome = await invite([...target, '--email', email, '--name', 'Ana']);

    expect(outcome.exitCode).toBe(2);
    expect(await usersOf(email)).toEqual([]);
  });
});
