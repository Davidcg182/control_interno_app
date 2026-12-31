import { withEntityContext } from '@app/database/client';
import { newEntityId, ownerPool, runtimeDatabase } from '@app/database/testing';
import { newId } from '@app/kernel/id';
import { afterAll, describe, expect, it } from 'vitest';
import { Audit } from '../domain/audit.ts';
import { leadOf } from '../domain/audit-participant.ts';
import { auditParticipants, auditRegulations, audits } from './audits.schema.ts';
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
    await repository.saveSelection(audit.entityId, { auditId: audit.id, codes: ['LEY-87-1993'] });
    const entityB = newEntityId();

    const seen = await withEntityContext(db, entityB, async (tx) => [
      ...(await tx.select().from(audits)),
      ...(await tx.select().from(auditParticipants)),
      ...(await tx.select().from(auditRegulations)),
    ]);

    expect(seen).toEqual([]);
  });

  it('replaces the chosen norms of an audit as a whole, and reads them sorted', async () => {
    const { audit } = await plantAudit();
    const { entityId } = audit;

    expect(await repository.findSelection(entityId, audit.id)).toEqual([]);
    await repository.saveSelection(entityId, {
      auditId: audit.id,
      codes: ['DEC-1083-2015', 'LEY-87-1993'],
    });
    await repository.saveSelection(entityId, {
      auditId: audit.id,
      codes: ['LEY-1474-2011', 'LEY-87-1993'],
    });

    expect(await repository.findSelection(entityId, audit.id)).toEqual([
      'LEY-1474-2011',
      'LEY-87-1993',
    ]);
    await repository.saveSelection(entityId, { auditId: audit.id, codes: [] });
    expect(await countRows('audit_regulations', audit.id)).toBe(0);
  });

  it('keeps the choice of each audit and entity apart', async () => {
    const first = await plantAudit();
    const second = await plantAudit(first.audit.entityId);
    await repository.saveSelection(first.audit.entityId, {
      auditId: first.audit.id,
      codes: ['LEY-87-1993'],
    });

    expect(await repository.findSelection(first.audit.entityId, second.audit.id)).toEqual([]);
    expect(await repository.findSelection(newEntityId(), first.audit.id)).toEqual([]);
  });

  it('refuses a choice for an audit of another entity (composite foreign key)', async () => {
    const { audit } = await plantAudit();

    await expect(
      repository.saveSelection(newEntityId(), { auditId: audit.id, codes: ['LEY-87-1993'] }),
    ).rejects.toMatchObject({ cause: { constraint: 'audit_regulations_audit_fk' } });
  });
});
