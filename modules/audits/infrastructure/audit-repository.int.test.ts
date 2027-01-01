import { withEntityContext } from '@app/database/client';
import { newEntityId, ownerPool, runtimeDatabase } from '@app/database/testing';
import { newId } from '@app/kernel/id';
import { err, ok } from '@app/kernel/result';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { Audit } from '../domain/audit.ts';
import { leadOf } from '../domain/audit-participant.ts';
import {
  type AuditPlanContent,
  changeAuditPlan,
  emptyAgendaRow,
  emptyAuditPlan,
} from '../domain/audit-plan.ts';
import { completeStep, reopenStep } from '../domain/audit-steps.ts';
import { changeSelection } from '../domain/audit-regulations.ts';
import {
  auditFormVersions,
  auditParticipants,
  auditPlans,
  auditRegulations,
  audits,
} from './audits.schema.ts';
import { createDrizzleAuditRepository } from './drizzle-audit-repository.ts';

const { db, close } = runtimeDatabase();
const owner = ownerPool();
const repository = createDrizzleAuditRepository(db);

afterAll(async () => {
  await close();
  await owner.end();
});

function auditOf(entityId: string, title = 'Contratación') {
  const audit = Audit.create({ id: newId(), entityId, title });
  if (!audit.ok) throw new Error(audit.error);
  return audit.value;
}

async function plantAudit(entityId = newEntityId(), userId = newId(), title?: string) {
  const audit = auditOf(entityId, title);
  await repository.create(audit, leadOf(audit, userId));
  return { audit, userId };
}

const countRows = async (table: string, auditId: string) => {
  const { rows } = await owner.query<{ n: number }>(
    `select count(*)::int as n from ${table} where ${table === 'audits' ? 'id' : 'audit_id'} = $1`,
    [auditId],
  );
  return rows[0]?.n;
};

const addNorms = ({ entityId, id }: Audit, codes: string[], addedBy = newId()) =>
  repository.updateSelection(entityId, id, () =>
    ok({ added: codes.map((code) => ({ code, addedBy })), removed: [] }),
  );

const changeNorms = ({ entityId, id }: Audit, changes: { add?: string[]; remove?: string[] }) =>
  repository.updateSelection(entityId, id, (current, inUse) =>
    changeSelection(
      current,
      { add: [], remove: [], ...changes },
      { userId: newId(), editAny: true },
      { approved: false, inUse },
    ),
  );

const rowsOf = async (auditId: string) =>
  (
    await owner.query<{ code: string; added_by: string | null; created_at: Date }>(
      'select code, added_by, created_at from audit_regulations where audit_id = $1 order by code',
      [auditId],
    )
  ).rows;

describe('DrizzleAuditRepository', () => {
  it('keeps one audit and one lead when created twice', async () => {
    const { audit, userId } = await plantAudit();

    await repository.create(audit, leadOf(audit, userId));

    expect(await countRows('audits', audit.id)).toBe(1);
    expect(await countRows('audit_participants', audit.id)).toBe(1);
  });

  it('finds the audit for its participant with their role and creation time', async () => {
    const { audit, userId } = await plantAudit();

    const found = await repository.findVisible(audit.entityId, audit.id, userId, false);

    expect(found).toEqual({
      id: audit.id,
      title: 'Contratación',
      type: 'internal_control',
      role: 'lead_auditor',
      createdAt: expect.any(Date) as Date,
      completedSteps: 0,
    });
  });

  it('finds nothing for another user of the entity or from another entity', async () => {
    const { audit, userId } = await plantAudit();
    const { entityId, id } = audit;

    expect(await repository.findVisible(entityId, id, newId(), false)).toBeNull();
    expect(await repository.findVisible(newEntityId(), id, userId, false)).toBeNull();
    expect(await repository.findVisible(newEntityId(), id, userId, true)).toBeNull();
  });

  it('lists only the audits of the participant, the most recent first, up to the limit', async () => {
    const entityId = newEntityId();
    const userId = newId();
    const older = await plantAudit(entityId, userId, 'Contratación');
    await plantAudit(entityId, newId(), 'Talento humano');
    const newer = await plantAudit(entityId, userId, 'Tesorería');

    const listed = await repository.listVisible(entityId, userId, false, 10);
    const limited = await repository.listVisible(entityId, userId, false, 1);

    expect(listed.map((a) => a.id)).toEqual([newer.audit.id, older.audit.id]);
    expect(limited.map((a) => a.id)).toEqual([newer.audit.id]);
  });

  it('reads every audit of the entity with includeAll, with the role only where they take part', async () => {
    const entityId = newEntityId();
    const headId = newId();
    const own = await plantAudit(entityId, headId, 'Contratación');
    const other = await plantAudit(entityId, newId(), 'Tesorería');
    await plantAudit();

    const listed = await repository.listVisible(entityId, headId, true, 10);
    const found = await repository.findVisible(entityId, other.audit.id, headId, true);

    expect(listed.map((a) => [a.id, a.role])).toEqual([
      [other.audit.id, null],
      [own.audit.id, 'lead_auditor'],
    ]);
    expect(found?.role).toBeNull();
  });

  it('adds a participant once, keeping the first role, and removes them', async () => {
    const { audit, userId } = await plantAudit();
    const { entityId, id: auditId } = audit;
    const helper = newId();

    const added = await repository.addParticipant({
      entityId,
      auditId,
      userId: helper,
      role: 'assistant',
    });
    const again = await repository.addParticipant({
      entityId,
      auditId,
      userId: helper,
      role: 'auditor',
    });

    expect([added, again]).toEqual([true, false]);
    expect(await repository.listParticipants(entityId, auditId)).toEqual(
      expect.arrayContaining([
        { userId, role: 'lead_auditor' },
        { userId: helper, role: 'assistant' },
      ]),
    );
    expect(await repository.removeParticipant(entityId, auditId, helper)).toBe(true);
    expect(await repository.removeParticipant(entityId, auditId, helper)).toBe(false);
    expect(await countRows('audit_participants', auditId)).toBe(1);
  });

  it('neither lists, adds nor removes participants from another entity', async () => {
    const { audit, userId } = await plantAudit();
    const stranger = newEntityId();

    expect(await repository.listParticipants(stranger, audit.id)).toEqual([]);
    expect(await repository.removeParticipant(stranger, audit.id, userId)).toBe(false);
    await expect(
      repository.addParticipant({
        entityId: stranger,
        auditId: audit.id,
        userId: newId(),
        role: 'auditor',
      }),
    ).rejects.toMatchObject({ cause: { constraint: 'audit_participants_audit_fk' } });
    expect(await countRows('audit_participants', audit.id)).toBe(1);
  });

  const partsOf = async (audit: Audit) =>
    (await repository.listParticipants(audit.entityId, audit.id))
      .map((p) => [p.userId, p.role])
      .sort();

  it('adds no lead when a creation is repeated after the lead changed', async () => {
    const { audit, userId } = await plantAudit();
    const next = newId();
    await repository.assignLead(leadOf(audit, next));

    await repository.create(audit, leadOf(audit, userId));

    expect(await partsOf(audit)).toEqual(
      [
        [userId, 'auditor'],
        [next, 'lead_auditor'],
      ].sort(),
    );
  });

  it('names a new lead, keeps the previous one as auditor and says who it was', async () => {
    const { audit, userId } = await plantAudit();
    const next = newId();

    const changed = await repository.assignLead(leadOf(audit, next));
    const again = await repository.assignLead(leadOf(audit, next));

    expect([changed, again]).toEqual([{ previousLeadUserId: userId }, null]);
    expect(await partsOf(audit)).toEqual(
      [
        [userId, 'auditor'],
        [next, 'lead_auditor'],
      ].sort(),
    );
  });

  it('promotes someone who already takes part', async () => {
    const { audit, userId } = await plantAudit();
    const helper = newId();
    const { entityId, id: auditId } = audit;
    await repository.addParticipant({ entityId, auditId, userId: helper, role: 'assistant' });

    await repository.assignLead(leadOf(audit, helper));

    expect(await partsOf(audit)).toEqual(
      [
        [userId, 'auditor'],
        [helper, 'lead_auditor'],
      ].sort(),
    );
  });

  it('leaves exactly one lead after simultaneous changes', async () => {
    const { audit } = await plantAudit();
    const candidates = Array.from({ length: 5 }, () => newId());

    await Promise.all(candidates.map((id) => repository.assignLead(leadOf(audit, id))));

    const roles = (await partsOf(audit)).map(([, role]) => role);
    expect(roles.filter((role) => role === 'lead_auditor')).toHaveLength(1);
    expect(roles).toHaveLength(6);
  });

  it('never removes the lead', async () => {
    const { audit, userId } = await plantAudit();

    expect(await repository.removeParticipant(audit.entityId, audit.id, userId)).toBe(false);
    expect(await countRows('audit_participants', audit.id)).toBe(1);
  });

  it('changes no lead from another entity', async () => {
    const { audit, userId } = await plantAudit();

    const changed = await repository.assignLead({
      ...leadOf(audit, newId()),
      entityId: newEntityId(),
    });

    expect(changed).toBeNull();
    expect(await partsOf(audit)).toEqual([[userId, 'lead_auditor']]);
  });

  it('rejects a second lead for the same audit in the database', async () => {
    const { audit } = await plantAudit();

    await expect(
      withEntityContext(db, audit.entityId, (tx) =>
        tx.insert(auditParticipants).values(leadOf(audit, newId())),
      ),
    ).rejects.toMatchObject({ cause: { code: '23505' } });
    expect(await countRows('audit_participants', audit.id)).toBe(1);
  });

  it('shows no row of entity A from entity B even without a filter', async () => {
    const { audit } = await plantAudit();
    await addNorms(audit, ['LEY-87-1993']);
    const entityB = newEntityId();

    const seen = await withEntityContext(db, entityB, async (tx) => [
      ...(await tx.select().from(audits)),
      ...(await tx.select().from(auditParticipants)),
      ...(await tx.select().from(auditRegulations)),
    ]);

    expect(seen).toEqual([]);
  });

  it('writes only the difference, and reads the chosen norms by code with their author', async () => {
    const { audit, userId } = await plantAudit();
    const { entityId, id } = audit;
    const other = newId();
    expect(await repository.findSelection(entityId, id)).toEqual([]);
    await addNorms(audit, ['LEY-87-1993', 'DEC-1083-2015'], userId);
    const kept = (await rowsOf(id)).find((r) => r.code === 'LEY-87-1993');

    const updated = await repository.updateSelection(entityId, id, () =>
      ok({ added: [{ code: 'LEY-1474-2011', addedBy: other }], removed: ['DEC-1083-2015'] }),
    );

    expect(updated).toEqual({
      ok: true,
      value: { added: [{ code: 'LEY-1474-2011', addedBy: other }], removed: ['DEC-1083-2015'] },
    });
    expect(await repository.findSelection(entityId, id)).toEqual([
      { code: 'LEY-1474-2011', addedBy: other },
      { code: 'LEY-87-1993', addedBy: userId },
    ]);
    expect((await rowsOf(id)).find((r) => r.code === 'LEY-87-1993')).toEqual(kept);
  });

  it('writes nothing when the change is refused or empty', async () => {
    const { audit, userId } = await plantAudit();
    await addNorms(audit, ['LEY-87-1993'], userId);
    const before = await rowsOf(audit.id);

    const refused = await repository.updateSelection(audit.entityId, audit.id, () =>
      err('refused'),
    );
    await repository.updateSelection(audit.entityId, audit.id, () =>
      ok({ added: [], removed: [] }),
    );

    expect(refused).toEqual({ ok: false, error: 'refused' });
    expect(await rowsOf(audit.id)).toEqual(before);
  });

  it('keeps the norms two people add at the same time (CA6)', async () => {
    const { audit } = await plantAudit();
    const codes = Array.from({ length: 5 }, (_, i) => `LEY-${String(i + 1)}-2000`);

    await Promise.all(codes.map((code) => changeNorms(audit, { add: [code] })));

    expect((await rowsOf(audit.id)).map((r) => r.code)).toEqual(codes);
  });

  it('leaves one norm when the last two are removed at the same time (CA5)', async () => {
    const { audit } = await plantAudit();
    await addNorms(audit, ['DEC-1083-2015', 'LEY-87-1993']);

    const results = await Promise.all(
      ['DEC-1083-2015', 'LEY-87-1993'].map((code) => changeNorms(audit, { remove: [code] })),
    );

    expect(results.filter((r) => !r.ok)).toEqual([{ ok: false, error: 'regulations_required' }]);
    expect(await rowsOf(audit.id)).toHaveLength(1);
  });

  it('reads the norms chosen before authors were kept as nobody’s (CA11)', async () => {
    const { audit } = await plantAudit();
    await owner.query(
      'insert into audit_regulations (entity_id, audit_id, code) values ($1, $2, $3)',
      [audit.entityId, audit.id, 'LEY-87-1993'],
    );

    expect(await repository.findSelection(audit.entityId, audit.id)).toEqual([
      { code: 'LEY-87-1993', addedBy: null },
    ]);
  });

  it('keeps the choice of each audit and entity apart', async () => {
    const first = await plantAudit();
    const second = await plantAudit(first.audit.entityId);
    await addNorms(first.audit, ['LEY-87-1993']);

    expect(await repository.findSelection(first.audit.entityId, second.audit.id)).toEqual([]);
    expect(await repository.findSelection(newEntityId(), first.audit.id)).toEqual([]);
  });

  it('changes nothing in an audit of another entity, without even asking what to change', async () => {
    const { audit } = await plantAudit();
    await addNorms(audit, ['LEY-87-1993']);
    const before = await rowsOf(audit.id);
    const decide = vi.fn(() => ok({ added: [], removed: ['LEY-87-1993'] }));

    expect(await repository.updateSelection(newEntityId(), audit.id, decide)).toEqual({
      ok: false,
      error: 'not_found',
    });
    expect(decide).not.toHaveBeenCalled();
    expect(await rowsOf(audit.id)).toEqual(before);
  });

  const progressOf = async (auditId: string) =>
    (
      await owner.query<{ completed_steps: number }>(
        'select completed_steps from audits where id = $1',
        [auditId],
      )
    ).rows[0]?.completed_steps;

  it('completes and reopens a step, and reads the progress back', async () => {
    const { audit, userId } = await plantAudit();
    const { entityId, id } = audit;
    const read = async () =>
      (await repository.findVisible(entityId, id, userId, false))?.completedSteps;

    const completed = await repository.updateProgress(entityId, id, (n) => completeStep(n, 'plan'));
    const afterCompleting = await read();
    const reopened = await repository.updateProgress(entityId, id, (n) => reopenStep(n, 'plan'));

    expect([completed, afterCompleting]).toEqual([{ ok: true, value: 1 }, 1]);
    expect([reopened, await read()]).toEqual([{ ok: true, value: 0 }, 0]);
  });

  it('leaves the progress as it was when the change is refused (CA3)', async () => {
    const { audit } = await plantAudit();
    const { entityId, id } = audit;
    await repository.updateProgress(entityId, id, (n) => completeStep(n, 'plan'));

    const refused = await repository.updateProgress(entityId, id, (n) =>
      completeStep(n, 'final_report'),
    );

    expect(refused).toEqual({ ok: false, error: 'step_locked' });
    expect(await progressOf(id)).toBe(1);
  });

  it('moves one step when two people complete it at the same time (CA6)', async () => {
    const { audit } = await plantAudit();
    const complete = () =>
      repository.updateProgress(audit.entityId, audit.id, (n) => completeStep(n, 'plan'));

    const results = await Promise.all([complete(), complete()]);

    expect(results.filter((r) => !r.ok)).toEqual([{ ok: false, error: 'step_already_completed' }]);
    expect(await progressOf(audit.id)).toBe(1);
  });

  it('changes no progress from another entity', async () => {
    const { audit } = await plantAudit();
    const decide = vi.fn(() => ok(6));

    expect(await repository.updateProgress(newEntityId(), audit.id, decide)).toEqual({
      ok: false,
      error: 'not_found',
    });
    expect(decide).not.toHaveBeenCalled();
    expect(await progressOf(audit.id)).toBe(0);
  });

  it.each([-1, 7])('rejects %i completed steps in the database', async (completed) => {
    const { audit } = await plantAudit();

    await expect(
      repository.updateProgress(audit.entityId, audit.id, () => ok(completed)),
    ).rejects.toMatchObject({ cause: { constraint: 'audits_completed_steps_range' } });
  });
});

describe('the form version of an audit', () => {
  const code = 'FO-EM-03';

  it('is none until pinned, and then the last one pinned (CA4)', async () => {
    const { audit } = await plantAudit();
    const { entityId, id } = audit;
    const [first, second] = [newId(), newId()];

    expect(await repository.findFormVersion(entityId, id, code)).toBeNull();
    await repository.pinFormVersion(entityId, id, code, first);
    await repository.pinFormVersion(entityId, id, code, second);
    await repository.pinFormVersion(entityId, id, 'FO-EM-04', first);

    expect(await repository.findFormVersion(entityId, id, code)).toBe(second);
    expect(await countRows('audit_form_versions', id)).toBe(2);
  });

  it('leaves one row when two people download at the same time', async () => {
    const { audit } = await plantAudit();
    const { entityId, id } = audit;
    const versionId = newId();
    const pin = () => repository.pinFormVersion(entityId, id, code, versionId);

    await Promise.all([pin(), pin(), pin()]);

    expect(await countRows('audit_form_versions', id)).toBe(1);
  });

  it('is neither seen nor written from another entity (CA7)', async () => {
    const { audit } = await plantAudit();
    const other = newEntityId();
    await repository.pinFormVersion(audit.entityId, audit.id, code, newId());

    expect(await repository.findFormVersion(other, audit.id, code)).toBeNull();
    await expect(repository.pinFormVersion(other, audit.id, code, newId())).rejects.toMatchObject({
      cause: { constraint: 'audit_form_versions_audit_fk' },
    });
    const seen = await withEntityContext(db, other, (tx) => tx.select().from(auditFormVersions));
    expect(seen).toEqual([]);
    expect(await countRows('audit_form_versions', audit.id)).toBe(1);
  });
});

describe('the plan of an audit', () => {
  const law87 = 'LEY-87-1993';
  const decree1083 = 'DEC-1083-2015';
  const onLaw87 = { criteria: [{ regulationCode: law87, text: 'Artículo 2' }] };

  const write = (
    { entityId, id }: Audit,
    revision: number,
    content: Partial<AuditPlanContent>,
    userId = newId(),
  ) =>
    repository.updatePlan(
      entityId,
      id,
      { planId: newId(), changeId: newId(), userId },
      ({ plan, ...state }) => {
        const change = changeAuditPlan(
          plan,
          { revision, content: { ...emptyAuditPlan, ...content } },
          state,
        );
        return change.ok ? ok({ ...change.value, decisions: [] }) : change;
      },
    );

  const storedPlans = async (auditId: string) =>
    (await owner.query('select * from audit_plans where audit_id = $1', [auditId])).rows as {
      content: object;
    }[];

  it('is none until written, and then reads back the same (CA1)', async () => {
    const { audit, userId } = await plantAudit();
    await addNorms(audit, [law87]);
    const content = {
      ...emptyAuditPlan,
      objective: 'Verificar «el proceso»\n\ty su "gestión" 🙂',
      startDate: '2026-12-10',
      ...onLaw87,
      agenda: [{ ...emptyAgendaRow, activity: 'Apertura', startTime: '08:00' }],
    };
    expect(await repository.findPlan(audit.entityId, audit.id)).toBeNull();

    const written = await write(audit, 0, content, userId);

    const found = await repository.findPlan(audit.entityId, audit.id);
    expect(found).toEqual({
      id: expect.any(String) as string,
      version: 1,
      revision: 1,
      content,
      updatedBy: userId,
      updatedAt: expect.any(Date) as Date,
      lastChangeId: expect.any(String) as string,
    });
    expect(written).toEqual({ ok: true, value: { changed: true, plan: found, proposal: null } });
  });

  it('keeps one row when it changes, and who changed it last', async () => {
    const { audit, userId } = await plantAudit();
    const first = await write(audit, 0, { scope: 'a' });
    const second = await write(audit, 1, { scope: 'b' }, userId);

    if (!first.ok || !second.ok) throw new Error('refused');
    const [before, after] = [first.value.plan, second.value.plan];
    expect(after).toMatchObject({ id: before?.id, revision: 2, updatedBy: userId });
    expect(after?.lastChangeId).not.toBe(before?.lastChangeId);
    expect(await storedPlans(audit.id)).toHaveLength(1);
  });

  it('writes nothing when the change is refused or says the same', async () => {
    const { audit } = await plantAudit();
    await write(audit, 0, { scope: 'a' });
    const before = await storedPlans(audit.id);

    const same = await write(audit, 0, { scope: 'a' });
    const refused = await write(audit, 0, { scope: 'b' });

    expect(same).toMatchObject({ ok: true, value: { changed: false, plan: { revision: 1 } } });
    expect(refused).toEqual({ ok: false, error: 'plan_changed' });
    expect(await storedPlans(audit.id)).toEqual(before);
  });

  it('reads as empty a field that was not kept', async () => {
    const { audit } = await plantAudit();
    await write(audit, 0, { scope: 'a' });
    await owner.query(`update audit_plans set content = content - 'agenda' where audit_id = $1`, [
      audit.id,
    ]);

    const found = await repository.findPlan(audit.entityId, audit.id);

    expect(found?.content).toEqual({ ...emptyAuditPlan, scope: 'a' });
  });

  it('lets one of two simultaneous savings win (CA4)', async () => {
    const { audit } = await plantAudit();

    for (const revision of [0, 1]) {
      const results = await Promise.all(
        ['a', 'b', 'c'].map((scope) =>
          write(audit, revision, { scope: `${scope}${String(revision)}` }),
        ),
      );

      expect(results.filter((r) => r.ok)).toHaveLength(1);
      expect(results.filter((r) => !r.ok)).toEqual([
        { ok: false, error: 'plan_changed' },
        { ok: false, error: 'plan_changed' },
      ]);
    }
    expect(await storedPlans(audit.id)).toHaveLength(1);
  });

  // Holds the audit row, queues both changes in the order given and lets them go.
  async function queued(
    audit: Audit,
    first: () => Promise<unknown>,
    second: () => Promise<unknown>,
  ) {
    const holder = await owner.connect();
    // The first one waits for the transaction that holds the row; the next, for its turn on the row.
    const waiting = async (count: number) => {
      await vi.waitFor(async () => {
        const { rows } = await holder.query<{ n: number }>(
          `select count(distinct pid)::int as n from pg_locks
           where not granted
             and (transactionid = pg_current_xact_id()::xid
               or (locktype = 'tuple' and relation = 'audits'::regclass))`,
        );
        expect(rows[0]?.n).toBe(count);
      });
    };
    try {
      await holder.query('begin');
      await holder.query('select 1 from audits where id = $1 for update', [audit.id]);
      const one = first();
      await waiting(1);
      const two = second();
      await waiting(2);
      await holder.query('commit');
      return await Promise.all([one, two]);
    } finally {
      await holder.query('rollback');
      holder.release();
    }
  }

  it('never ends up using a norm the audit no longer has, whoever comes first (CA7)', async () => {
    const plant = async () => {
      const { audit } = await plantAudit();
      await addNorms(audit, [law87, decree1083]);
      return {
        audit,
        use: () => write(audit, 0, onLaw87),
        remove: () => changeNorms(audit, { remove: [law87] }),
      };
    };

    const a = await plant();
    expect(await queued(a.audit, a.use, a.remove)).toMatchObject([
      { ok: true },
      { ok: false, error: 'regulation_in_use' },
    ]);
    const b = await plant();
    expect(await queued(b.audit, b.remove, b.use)).toMatchObject([
      { ok: true },
      { ok: false, error: 'criterion_regulation_not_chosen' },
    ]);
  });

  it('is neither seen nor written from another entity, also without a filter (CA3)', async () => {
    const { audit } = await plantAudit();
    await write(audit, 0, { scope: 'a' });
    const other = newEntityId();
    const before = await storedPlans(audit.id);
    const decide = vi.fn(() => err('refused'));

    expect(await repository.findPlan(other, audit.id)).toBeNull();
    expect(
      await repository.updatePlan(
        other,
        audit.id,
        { planId: newId(), changeId: newId(), userId: newId() },
        decide,
      ),
    ).toEqual({ ok: false, error: 'not_found' });
    expect(decide).not.toHaveBeenCalled();
    const [seen, changed] = await withEntityContext(db, other, async (tx) => [
      await tx.select().from(auditPlans),
      await tx.update(auditPlans).set({ revision: 9 }).returning(),
    ]);
    expect([seen, changed]).toEqual([[], []]);
    expect(await storedPlans(audit.id)).toEqual(before);
  });

  it('cannot belong to an audit of another entity', async () => {
    const { audit } = await plantAudit();
    const entityId = newEntityId();

    await expect(
      withEntityContext(db, entityId, (tx) =>
        tx.insert(auditPlans).values({
          id: newId(),
          entityId,
          auditId: audit.id,
          version: 1,
          revision: 1,
          content: emptyAuditPlan,
          updatedBy: newId(),
          lastChangeId: newId(),
        }),
      ),
    ).rejects.toMatchObject({ cause: { constraint: 'audit_plans_audit_fk' } });
  });
});
