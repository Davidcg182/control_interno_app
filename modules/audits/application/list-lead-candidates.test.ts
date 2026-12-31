import { describe, expect, it } from 'vitest';
import { listLeadCandidates } from './list-lead-candidates.ts';
import {
  createInMemoryAudits,
  plantAssistant,
  plantAuditor,
  plantHead,
} from './testing/in-memory-audits.ts';

describe('listLeadCandidates', () => {
  const setup = () => {
    const audits = createInMemoryAudits();
    const head = plantHead(audits);
    const { entityId } = head;
    const ana = plantAuditor(audits, { entityId });
    const disabled = plantAuditor(audits, { entityId });
    audits.disableMember(disabled.userId);
    plantAssistant(audits, { entityId });
    plantAuditor(audits);
    return { audits, head, ana };
  };

  it('lists the active members of the entity who edit audits, sorted by name', async () => {
    const { audits, head, ana } = setup();
    audits.store.members = audits.store.members.map((m) => {
      if (m.userId === head.userId) return { ...m, displayName: 'Óscar' };
      return m.userId === ana.userId ? { ...m, displayName: 'Zoe' } : m;
    });

    expect(await listLeadCandidates(audits, { actor: head })).toEqual({
      ok: true,
      value: [
        { userId: head.userId, displayName: 'Óscar' },
        { userId: ana.userId, displayName: 'Zoe' },
      ],
    });
  });

  it.each(['audits:audit:create', 'audits:participant:assign_all'])(
    'is allowed with only %s',
    async (capability) => {
      const { audits, head } = setup();

      const result = await listLeadCandidates(audits, {
        actor: { ...head, capabilities: [capability] },
      });

      expect(result.ok).toBe(true);
    },
  );

  it('forbids who can neither create audits nor name their lead', async () => {
    const { audits, ana } = setup();

    expect(await listLeadCandidates(audits, { actor: ana })).toEqual({
      ok: false,
      error: 'forbidden',
    });
  });
});
