import { newId } from '@app/kernel/id';
import { describe, expect, it } from 'vitest';
import { createAudit } from './create-audit.ts';
import { getAuditRegulations } from './get-audit-regulations.ts';
import { setAuditRegulations } from './set-audit-regulations.ts';
import { createInMemoryAudits, plantAuditor } from './testing/in-memory-audits.ts';

describe('getAuditRegulations', () => {
  const setup = async () => {
    const audits = createInMemoryAudits();
    const ana = plantAuditor(audits);
    const created = await createAudit(audits, {
      actor: ana,
      auditId: newId(),
      title: 'Contratación',
    });
    if (!created.ok) throw new Error(created.error);
    return { audits, ana, auditId: created.value.id };
  };

  it('shows the chosen norms and the ones available today (CA7)', async () => {
    const { audits, ana, auditId } = await setup();
    await setAuditRegulations(audits, { actor: ana, auditId, codes: ['LEY-87-1993'] });

    expect(await getAuditRegulations(audits, { actor: ana, auditId })).toEqual({
      ok: true,
      value: {
        selected: ['LEY-87-1993'],
        available: [
          { code: 'DEC-1083-2015', title: 'Decreto 1083 de 2015' },
          { code: 'LEY-1474-2011', title: 'Ley 1474 de 2011' },
          { code: 'LEY-87-1993', title: 'Ley 87 de 1993' },
        ],
      },
    });
  });

  it('shows an empty choice for an audit that has none yet', async () => {
    const { audits, ana, auditId } = await setup();

    const result = await getAuditRegulations(audits, { actor: ana, auditId });

    expect(result.ok && result.value.selected).toEqual([]);
  });

  it('forbids an actor without audits:audit:read, and hides the audit from a non-participant', async () => {
    const { audits, ana, auditId } = await setup();
    const other = plantAuditor(audits, { entityId: ana.entityId });

    expect(
      await getAuditRegulations(audits, {
        actor: { ...ana, capabilities: ['audits:access'] },
        auditId,
      }),
    ).toEqual({ ok: false, error: 'forbidden' });
    expect(await getAuditRegulations(audits, { actor: other, auditId })).toEqual({
      ok: false,
      error: 'not_found',
    });
  });
});
