import { newId } from '@app/kernel/id';
import { describe, expect, it } from 'vitest';
import type { AuditPlanContent } from '../domain/audit-plan.ts';
import { completeStep } from '../domain/audit-steps.ts';
import type { PlanSuggestion } from '../domain/plan-suggestions.ts';
import type { AuditActor } from './actor.ts';
import { getPlanSuggestions } from './get-plan-suggestions.ts';
import { rejectPlanSuggestion } from './reject-plan-suggestion.ts';
import { saveAuditPlan, type SaveAuditPlanInput } from './save-audit-plan.ts';
import { plantAuditor, plantHead } from './testing/in-memory-audits.ts';
import { law87, plantReadyPlan, readyPlan } from './testing/plan-suggestions-fixture.ts';

async function setup() {
  const s = await plantReadyPlan();
  const proposalId = newId();
  const suggested = await s.suggest({ proposalId });
  if (!suggested.ok) throw new Error(suggested.error);
  const [resources, risks, criterion] = suggested.value.suggestions as [
    PlanSuggestion,
    PlanSuggestion,
    PlanSuggestion,
  ];
  const { audits, auditId, lead } = s;
  const logged = audits.store.activityEntries.length;
  const input = (
    content: Partial<AuditPlanContent>,
    accepted: PlanSuggestion[],
  ): SaveAuditPlanInput => ({
    actor: lead,
    auditId,
    revision: 1,
    content: { ...readyPlan, ...content },
    acceptedSuggestionIds: accepted.map(({ id }) => id),
  });
  return {
    ...s,
    proposalId,
    resources,
    risks,
    criterion,
    input,
    save: (...args: Parameters<typeof input>) => saveAuditPlan(audits, input(...args)),
    reject: (suggestionId: string, actor: AuditActor = lead, audit = auditId) =>
      rejectPlanSuggestion(audits, { actor, auditId: audit, suggestionId }),
    pending: async () => {
      const found = await getPlanSuggestions(audits, { actor: lead, auditId });
      if (!found.ok) throw new Error(found.error);
      return found.value.suggestions;
    },
    decisions: () =>
      audits.store.decisions.map(({ suggestionId, decision }) => [suggestionId, decision]),
    entries: () => audits.store.activityEntries.slice(logged),
  };
}

describe('using suggestions', () => {
  it('is decided when the plan is saved, from what the plan says (CA7)', async () => {
    const s = await setup();

    await s.save(
      {
        resources: `Un portátil\n\n${s.resources.text}`,
        criteria: [{ regulationCode: law87, text: 'Otra cosa' }],
      },
      [s.resources, s.risks, s.criterion],
    );

    expect(s.decisions()).toEqual([
      [s.resources.id, 'applied'],
      [s.criterion.id, 'edited'],
    ]);
    expect(await s.pending()).toEqual([s.risks]);
    const details = { proposalId: s.proposalId };
    expect(s.entries().map((e) => [e.action, e.origin, e.recordedBy, e.details])).toEqual([
      ['audits:audit:plan_updated', 'user', s.lead.userId, expect.anything()],
      [
        'audits:plan_suggestion:applied',
        'user',
        s.lead.userId,
        { ...details, suggestionId: s.resources.id },
      ],
      [
        'audits:plan_suggestion:edited',
        'user',
        s.lead.userId,
        { ...details, suggestionId: s.criterion.id },
      ],
    ]);
  });

  it('leaves pending what was accepted by nobody', async () => {
    const s = await setup();

    await s.save({ resources: s.resources.text }, []);

    expect(s.decisions()).toEqual([]);
    expect(await s.pending()).toHaveLength(3);
  });

  it('decides nothing when the plan is refused', async () => {
    const s = await setup();

    const refused = await saveAuditPlan(s.audits, {
      ...s.input({ resources: s.resources.text }, [s.resources]),
      revision: 0,
    });

    expect(refused).toEqual({ ok: false, error: 'plan_changed' });
    expect([s.decisions(), s.entries()]).toEqual([[], []]);
  });

  it('is logged once, also when the log failed and the plan is sent again (CA9)', async () => {
    const s = await setup();
    const input = s.input({ resources: s.resources.text }, [s.resources]);
    const log = s.audits.activityLog;
    const activityLog = {
      record: (entry: Parameters<typeof log.record>[0]) =>
        entry.action === 'audits:plan_suggestion:applied'
          ? Promise.reject(new Error('log down'))
          : log.record(entry),
    };
    await expect(saveAuditPlan({ ...s.audits, activityLog }, input)).rejects.toThrow('log down');

    for (const actor of [s.head, s.lead]) {
      const again = await saveAuditPlan(s.audits, { ...input, actor });
      expect(again).toEqual({ ok: true, value: { changed: false } });
    }

    const applied = s.entries().filter((e) => e.action === 'audits:plan_suggestion:applied');
    expect(applied).toMatchObject([{ recordedBy: s.lead.userId }]);
    expect(s.decisions()).toHaveLength(1);
  });
});

describe('rejecting a suggestion', () => {
  it('takes it away at once and leaves one trace, however many times it is sent (CA7)', async () => {
    const s = await setup();
    const planBefore = structuredClone(s.audits.store.plans);

    for (const actor of [s.lead, s.head]) {
      expect(await s.reject(s.risks.id, actor)).toEqual({ ok: true, value: undefined });
    }

    expect(await s.pending()).toEqual([s.resources, s.criterion]);
    expect(s.entries()).toEqual([
      {
        id: expect.any(String) as string,
        entityId: s.entityId,
        recordedBy: s.lead.userId,
        origin: 'user',
        action: 'audits:plan_suggestion:rejected',
        subject: { type: 'audit', id: s.auditId },
        details: { proposalId: s.proposalId, suggestionId: s.risks.id },
      },
    ]);
    expect(s.audits.store.plans).toEqual(planBefore);
  });

  it('is refused once it was used, and using it is ignored once rejected', async () => {
    const s = await setup();
    await s.reject(s.risks.id);
    await s.save({ resources: s.resources.text, risksAndOpportunities: s.risks.text }, [
      s.resources,
      s.risks,
    ]);

    expect(await s.reject(s.resources.id)).toEqual({ ok: false, error: 'suggestion_decided' });
    expect(s.decisions()).toEqual([
      [s.risks.id, 'rejected'],
      [s.resources.id, 'applied'],
    ]);
  });

  it('is not found in an older proposal nor when it does not exist', async () => {
    const s = await setup();
    await s.suggest();

    for (const id of [s.risks.id, newId()]) {
      expect(await s.reject(id)).toEqual({ ok: false, error: 'not_found' });
    }
    expect(s.decisions()).toEqual([]);
  });

  it('is only for who writes the plan, while it is not approved (CA10)', async () => {
    const s = await setup();
    const { audits, entityId, auditId, companion, assistant } = s;

    for (const actor of [companion, assistant]) {
      expect(await s.reject(s.risks.id, actor)).toEqual({ ok: false, error: 'forbidden' });
    }
    for (const actor of [plantAuditor(audits, { entityId }), plantHead(audits)]) {
      expect(await s.reject(s.risks.id, actor)).toEqual({ ok: false, error: 'not_found' });
    }
    expect(await s.reject(s.risks.id, s.lead, newId())).toEqual({ ok: false, error: 'not_found' });
    await audits.audits.updateProgress(entityId, auditId, (n) => completeStep(n, 'plan'));
    expect(await s.reject(s.risks.id)).toEqual({ ok: false, error: 'plan_approved' });
    expect([s.decisions(), s.entries()]).toEqual([[], []]);
  });
});
