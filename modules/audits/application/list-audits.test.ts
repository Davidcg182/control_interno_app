import { describe, expect, it } from 'vitest';
import { getAudit } from './get-audit.ts';
import { listAudits } from './list-audits.ts';
import {
  createInMemoryAudits,
  plantAudit,
  plantAuditor,
  plantHead,
} from './testing/in-memory-audits.ts';

describe('listAudits', () => {
  const setup = () => {
    let minutes = 0;
    const audits = createInMemoryAudits({
      now: () => new Date(Date.UTC(2026, 11, 2, 8, minutes++)),
    });
    const create = async (lead: ReturnType<typeof plantAuditor>, title: string) => {
      const head = plantHead(audits, { entityId: lead.entityId });
      const auditId = await plantAudit(audits, { head, lead, title });
      const seen = await getAudit(audits, { actor: lead, auditId });
      if (!seen.ok) throw new Error(seen.error);
      return seen.value;
    };
    return { audits, create };
  };

  it('lists only the audits the actor takes part in, the most recent first', async () => {
    const { audits, create } = setup();
    const ana = plantAuditor(audits);
    const luis = plantAuditor(audits, { entityId: ana.entityId });
    const older = await create(ana, 'Contratación');
    await create(luis, 'Talento humano');
    const newer = await create(ana, 'Tesorería');

    expect(await listAudits(audits, { actor: ana })).toEqual({ ok: true, value: [newer, older] });
  });

  it('lists nothing of another entity', async () => {
    const { audits, create } = setup();
    const ana = plantAuditor(audits);
    const bea = plantAuditor(audits);
    await create(ana, 'Contratación');

    expect(await listAudits(audits, { actor: { ...bea, userId: ana.userId } })).toEqual({
      ok: true,
      value: [],
    });
  });

  it('forbids an actor without audits:audit:read', async () => {
    const { audits } = setup();
    const ana = plantAuditor(audits);

    expect(await listAudits(audits, { actor: { ...ana, capabilities: [] } })).toEqual({
      ok: false,
      error: 'forbidden',
    });
  });
});
