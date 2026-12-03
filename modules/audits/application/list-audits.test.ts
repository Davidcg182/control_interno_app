import { newId } from '@app/kernel/id';
import { describe, expect, it } from 'vitest';
import { createAudit } from './create-audit.ts';
import { listAudits } from './list-audits.ts';
import { createInMemoryAudits, plantAuditor } from './testing/in-memory-audits.ts';

describe('listAudits', () => {
  const setup = () => {
    let minutes = 0;
    const audits = createInMemoryAudits({
      now: () => new Date(Date.UTC(2026, 11, 2, 8, minutes++)),
    });
    const create = async (actor: ReturnType<typeof plantAuditor>, title: string) => {
      const created = await createAudit(audits, { actor, auditId: newId(), title });
      if (!created.ok) throw new Error(created.error);
      return created.value;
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
