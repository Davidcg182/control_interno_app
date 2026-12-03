import { newId } from '@app/kernel/id';
import { describe, expect, it } from 'vitest';
import { createAudit } from './create-audit.ts';
import { getAudit } from './get-audit.ts';
import { createInMemoryAudits, plantAuditor } from './testing/in-memory-audits.ts';

describe('getAudit', () => {
  const setup = async () => {
    const audits = createInMemoryAudits();
    const ana = plantAuditor(audits);
    const created = await createAudit(audits, {
      actor: ana,
      auditId: newId(),
      title: 'Contratación',
    });
    if (!created.ok) throw new Error(created.error);
    return { audits, ana, audit: created.value };
  };

  it('shows the audit to a participant with their role', async () => {
    const { audits, ana, audit } = await setup();

    expect(await getAudit(audits, { actor: ana, auditId: audit.id })).toEqual({
      ok: true,
      value: audit,
    });
  });

  it.each([
    [
      'another user of the same entity',
      (ana: { entityId: string }) => ({ entityId: ana.entityId }),
    ],
    ['a user of another entity', () => ({})],
  ])('answers not_found to %s', async (_case, sameEntity) => {
    const { audits, ana, audit } = await setup();
    const other = plantAuditor(audits, sameEntity(ana));

    expect(await getAudit(audits, { actor: other, auditId: audit.id })).toEqual({
      ok: false,
      error: 'not_found',
    });
  });

  it('answers not_found for an audit that does not exist', async () => {
    const { audits, ana } = await setup();

    expect(await getAudit(audits, { actor: ana, auditId: newId() })).toEqual({
      ok: false,
      error: 'not_found',
    });
  });

  it('forbids an actor without audits:audit:read', async () => {
    const { audits, ana, audit } = await setup();
    const actor = { ...ana, capabilities: ['audits:access'] };

    expect(await getAudit(audits, { actor, auditId: audit.id })).toEqual({
      ok: false,
      error: 'forbidden',
    });
  });
});
