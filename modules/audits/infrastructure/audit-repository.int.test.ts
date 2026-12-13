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

    const found = await repository.findForParticipant(audit.entityId, audit.id, userId);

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

    expect(await repository.findForParticipant(audit.entityId, audit.id, newId())).toBeNull();
    expect(await repository.findForParticipant(newEntityId(), audit.id, userId)).toBeNull();
  });

  it('lists only the audits of the participant, the most recent first, up to the limit', async () => {
    const entityId = newEntityId();
    const userId = newId();
    const older = await plantAudit(entityId, userId, 'Contratación');
    await plantAudit(entityId, newId(), 'Talento humano');
    const newer = await plantAudit(entityId, userId, 'Tesorería');

    const listed = await repository.listForParticipant(entityId, userId, 10);
    const limited = await repository.listForParticipant(entityId, userId, 1);

    expect(listed.map((a) => a.id)).toEqual([newer.audit.id, older.audit.id]);
    expect(limited.map((a) => a.id)).toEqual([newer.audit.id]);
  });

  it('rejects a second lead for the same audit', async () => {
    const { audit } = await plantAudit();

    await expect(repository.create(audit, leadOf(audit, newId()))).rejects.toMatchObject({
      cause: { code: '23505' },
    });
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
