import { newId } from '@app/kernel/id';
import { describe, expect, it } from 'vitest';
import { completeStep } from '../domain/audit-steps.ts';
import { getAudit } from './get-audit.ts';
import {
  createInMemoryAudits,
  plantAssistant,
  plantAudit,
  plantAuditor,
  plantHead,
} from './testing/in-memory-audits.ts';

describe('getAudit', () => {
  const setup = async () => {
    const audits = createInMemoryAudits();
    const ana = plantAuditor(audits);
    const head = plantHead(audits, { entityId: ana.entityId });
    const auditId = await plantAudit(audits, { head, lead: ana });
    return { audits, ana, head, auditId };
  };

  it('shows the audit to a participant with their role', async () => {
    const { audits, ana, auditId } = await setup();

    expect(await getAudit(audits, { actor: ana, auditId })).toEqual({
      ok: true,
      value: {
        id: auditId,
        title: 'Contratación',
        type: 'internal_control',
        role: 'lead_auditor',
        createdAt: expect.any(Date) as Date,
        canManageParticipants: true,
        canAssignLead: false,
        steps: [
          { step: 'plan', status: 'available' },
          { step: 'checklist', status: 'locked' },
          { step: 'preliminary_report', status: 'locked' },
          { step: 'auditor_evaluation', status: 'locked' },
          { step: 'final_report', status: 'locked' },
          { step: 'improvement_plan', status: 'locked' },
        ],
      },
    });
  });

  it('shows the head, the lead and an assistant the same progress', async () => {
    const { audits, ana, head, auditId } = await setup();
    const { entityId } = ana;
    const assistant = plantAssistant(audits, { entityId });
    await audits.audits.addParticipant({
      entityId,
      auditId,
      userId: assistant.userId,
      role: 'assistant',
    });
    await audits.audits.updateProgress(entityId, auditId, (completed) =>
      completeStep(completed, 'plan'),
    );

    for (const actor of [head, ana, assistant]) {
      const seen = await getAudit(audits, { actor, auditId });
      expect(seen.ok && seen.value.steps.map((s) => s.status)).toEqual([
        'completed',
        'available',
        'locked',
        'locked',
        'locked',
        'locked',
      ]);
    }
  });

  it.each([
    [
      'another user of the same entity',
      (ana: { entityId: string }) => ({ entityId: ana.entityId }),
    ],
    ['a user of another entity', () => ({})],
  ])('answers not_found to %s', async (_case, sameEntity) => {
    const { audits, ana, auditId } = await setup();
    const other = plantAuditor(audits, sameEntity(ana));

    expect(await getAudit(audits, { actor: other, auditId })).toEqual({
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
    const { audits, ana, auditId } = await setup();
    const actor = { ...ana, capabilities: ['audits:access'] };

    expect(await getAudit(audits, { actor, auditId })).toEqual({
      ok: false,
      error: 'forbidden',
    });
  });
});
