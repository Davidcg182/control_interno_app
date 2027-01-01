import { newId } from '@app/kernel/id';
import { describe, expect, it } from 'vitest';
import { completeStep } from '../domain/audit-steps.ts';
import { changeAuditRegulations } from './change-audit-regulations.ts';
import { getPlanSuggestions } from './get-plan-suggestions.ts';
import { saveAuditPlan } from './save-audit-plan.ts';
import { suggestAuditPlan } from './suggest-audit-plan.ts';
import { createFakePlanAdvisor, plantAuditor, plantHead } from './testing/in-memory-audits.ts';
import {
  decree1083,
  law87,
  plantReadyPlan,
  readyPlan,
  testPlanDraft,
} from './testing/plan-suggestions-fixture.ts';

async function setup() {
  let now = new Date('2026-12-12T15:00:00Z');
  const s = await plantReadyPlan(() => now);
  const before = structuredClone(s.audits.store.activityEntries);
  return {
    ...s,
    setNow: (iso: string) => {
      now = new Date(iso);
    },
    newEntries: () => s.audits.store.activityEntries.slice(before.length),
    nothingKept: () => {
      expect(s.audits.store.proposals).toEqual([]);
      expect(s.audits.store.activityEntries).toEqual(before);
    },
  };
}

describe('asking for suggestions', () => {
  it('gives the three fields to the lead and to a head who takes no part (CA1)', async () => {
    const { suggest, head, lead } = await setup();

    for (const actor of [lead, head]) {
      const answered = await suggest({ actor });

      expect(answered).toMatchObject({
        ok: true,
        value: {
          suggestions: [
            { field: 'resources', text: 'Humanos\n- 1 auditor líder' },
            { field: 'risksAndOpportunities' },
            {
              field: 'criteria',
              regulationCode: law87,
              citation: {
                passageId: `passage-${law87}`,
                versionId: `version-${law87}`,
                label: 'Ley 87 de 1993, art. 12, lit. e)',
                leadIn: 'Serán funciones del auditor interno las siguientes:',
              },
            },
          ],
          discarded: 1,
          uncoveredCodes: [],
        },
      });
    }
  });

  it('keeps which plan, model and instructions it came from', async () => {
    const { suggest, audits, auditId, entityId, lead } = await setup();
    const proposalId = newId();

    await suggest({ proposalId });

    expect(audits.store.proposals).toEqual([
      expect.objectContaining({
        id: proposalId,
        entityId,
        auditId,
        planId: audits.store.plans[0]?.id,
        planRevision: 1,
        requestedBy: lead.userId,
        model: 'fake-model',
        promptVersion: 'fake-prompt-v1',
      }),
    ]);
  });

  it('names the chosen norm without a criterion (CA4)', async () => {
    const { suggest, audits, head, auditId } = await setup();
    await changeAuditRegulations(audits, { actor: head, auditId, add: [decree1083], remove: [] });
    audits.regulationsStore.retired.add(decree1083);

    expect(await suggest()).toMatchObject({ ok: true, value: { uncoveredCodes: [decree1083] } });
  });

  it('sends the saved plan and how many people there are, and no name (CA13)', async () => {
    const { suggest, audits } = await setup();

    await suggest();

    expect(audits.advisor.requests).toEqual([
      {
        title: 'Contratación',
        objective: readyPlan.objective,
        scope: readyPlan.scope,
        auditedArea: readyPlan.auditedArea,
        auditedProcess: readyPlan.auditedProcess,
        team: { leadAuditors: 1, auditors: 1, assistants: 1 },
        passages: [
          {
            ref: 'F-01',
            heading: 'Ley 87 de 1993 — Artículo 12. Funciones',
            leadIn: 'Serán funciones del auditor interno las siguientes:',
            text: expect.stringContaining('e) Velar') as string,
          },
        ],
      },
    ]);
    expect(audits.regulationsStore.passageRequests).toEqual([
      {
        query: `${readyPlan.objective}\n${readyPlan.scope}`,
        asOf: '2026-12-12',
        codes: [law87],
        perNorm: 8,
      },
    ]);
  });
});

describe('what is not asked to the model', () => {
  it('is a plan that lacks a norm, the objective or the scope (CA2)', async () => {
    const { suggest, audits, auditId, lead, nothingKept } = await setup();
    audits.store.selections = [];
    audits.store.plans = audits.store.plans.map((plan) => ({
      ...plan,
      content: { ...plan.content, scope: '' },
    }));

    expect(await suggest()).toEqual({
      ok: false,
      error: 'missing_plan_data',
      missing: ['regulations', 'scope'],
    });
    audits.store.plans = [];
    expect(
      await suggestAuditPlan(audits, { actor: lead, auditId, proposalId: newId() }),
    ).toMatchObject({ missing: ['regulations', 'objective', 'scope'] });
    expect(audits.advisor.requests).toEqual([]);
    nothingKept();
  });

  it('is an approved plan (CA10)', async () => {
    const { suggest, audits, entityId, auditId, nothingKept } = await setup();
    await audits.audits.updateProgress(entityId, auditId, (n) => completeStep(n, 'plan'));

    expect(await suggest()).toEqual({ ok: false, error: 'plan_approved' });
    expect(audits.advisor.requests).toEqual([]);
    nothingKept();
  });

  it('is the sixth proposal of the day, and the next day is another one (D11)', async () => {
    const { suggest, audits, setNow } = await setup();
    for (let i = 0; i < 5; i++) expect((await suggest()).ok).toBe(true);

    expect(await suggest()).toEqual({ ok: false, error: 'daily_limit' });
    expect(audits.advisor.requests).toHaveLength(5);

    // Midnight in Colombia.
    setNow('2026-12-13T05:00:00Z');
    expect((await suggest()).ok).toBe(true);
  });

  it('is anything from who does not write the plan, or does not see the audit (CA10)', async () => {
    const { suggest, audits, auditId, companion, assistant, entityId, lead, nothingKept } =
      await setup();
    const missing = { ok: false, error: 'not_found' };

    for (const actor of [companion, assistant]) {
      const forbidden = { ok: false, error: 'forbidden' };
      expect(await suggest({ actor })).toEqual(forbidden);
      expect(await getPlanSuggestions(audits, { actor, auditId })).toEqual(forbidden);
    }
    for (const actor of [plantAuditor(audits, { entityId }), plantHead(audits)]) {
      expect(await suggest({ actor })).toEqual(missing);
      expect(await getPlanSuggestions(audits, { actor, auditId })).toEqual(missing);
    }
    expect(await suggest({ actor: lead, auditId: newId() })).toEqual(missing);
    expect(audits.advisor.requests).toEqual([]);
    nothingKept();
  });
});

describe('when the main model ran out and there is a backup', () => {
  const withBackup = async () => {
    const s = await setup();
    const backup = createFakePlanAdvisor();
    backup.model = 'backup-model';
    s.audits.backupAdvisor = backup;
    s.audits.advisor.failure = 'quota_exhausted';
    return { ...s, backup };
  };

  it('says so at once and waits to be asked, so the person knows who answers', async () => {
    const { suggest, backup, nothingKept } = await withBackup();

    expect(await suggest()).toEqual({ ok: false, error: 'backup_available' });
    expect(backup.requests).toEqual([]);
    nothingKept();
  });

  it('asks the backup when told to, and keeps which model wrote it', async () => {
    const { suggest, audits } = await withBackup();

    expect(await suggest({ useBackup: true })).toMatchObject({ ok: true });
    expect(audits.advisor.requests).toEqual([]);
    expect(audits.store.proposals).toMatchObject([{ model: 'backup-model' }]);
  });

  it('answers quota_exhausted when the backup ran out too', async () => {
    const { suggest, backup } = await withBackup();
    backup.failure = 'quota_exhausted';

    expect(await suggest({ useBackup: true })).toEqual({ ok: false, error: 'quota_exhausted' });
  });

  it.each(['unavailable', 'invalid_output'] as const)(
    'does not offer it for %s',
    async (failure) => {
      const { suggest, audits } = await withBackup();
      audits.advisor.failure = failure;

      expect(await suggest()).toEqual({ ok: false, error: failure });
    },
  );

  it('does not offer it when what ran out is the search of the norms', async () => {
    const { suggest, audits } = await withBackup();
    audits.regulationsStore.passagesFail = 'quota_exhausted';

    expect(await suggest()).toEqual({ ok: false, error: 'quota_exhausted' });
  });
});

describe('when the assistant fails (CA11)', () => {
  it.each(['quota_exhausted', 'unavailable', 'invalid_output'] as const)(
    'answers %s and keeps nothing',
    async (failure) => {
      const { suggest, audits, nothingKept } = await setup();
      audits.advisor.failure = failure;

      expect(await suggest()).toEqual({ ok: false, error: failure });
      nothingKept();
    },
  );

  it.each(['quota_exhausted', 'unavailable'] as const)(
    'answers %s when the norms cannot be searched, without asking the model',
    async (failure) => {
      const { suggest, audits, nothingKept } = await setup();
      audits.regulationsStore.passagesFail = failure;

      expect(await suggest()).toEqual({ ok: false, error: failure });
      expect(audits.advisor.requests).toEqual([]);
      nothingKept();
    },
  );

  it('answers invalid_output when nothing of what it wrote can be believed', async () => {
    const { suggest, audits, nothingKept } = await setup();
    audits.advisor.draft = {
      resources: ['Conocer la Ley 87 de 1993'],
      risksAndOpportunities: [],
      criteria: testPlanDraft.criteria.slice(1),
    };

    expect(await suggest()).toEqual({ ok: false, error: 'invalid_output' });
    nothingKept();
  });
});

describe('the trace of a proposal (CA9)', () => {
  it('says who asked, that the AI wrote it, and nothing of what it says', async () => {
    const { suggest, newEntries, entityId, auditId, lead } = await setup();
    const proposalId = newId();

    await suggest({ proposalId, correlationId: 'corr-0001' });

    expect(newEntries()).toEqual([
      {
        id: proposalId,
        entityId,
        recordedBy: lead.userId,
        origin: 'ai',
        action: 'audits:plan_proposal:created',
        subject: { type: 'audit', id: auditId },
        details: { proposalId },
        correlationId: 'corr-0001',
      },
    ]);
  });

  it('is completed by a retry, which neither asks the model again nor repeats it', async () => {
    const { suggest, audits, auditId, lead, newEntries } = await setup();
    const input = { actor: lead, auditId, proposalId: newId() };
    const activityLog = { record: () => Promise.reject(new Error('log down')) };
    await expect(suggestAuditPlan({ ...audits, activityLog }, input)).rejects.toThrow('log down');
    expect(newEntries()).toEqual([]);

    const first = await suggest(input);
    const second = await suggest(input);

    expect(first).toMatchObject({ ok: true, value: { discarded: 1 } });
    expect(second).toEqual(first);
    expect(newEntries()).toHaveLength(1);
    expect(audits.store.proposals).toHaveLength(1);
    expect(audits.advisor.requests).toHaveLength(1);
  });
});

describe('coming back to the suggestions', () => {
  it('finds the ones still pending, without asking again (CA8)', async () => {
    const { suggest, audits, auditId, head, lead } = await setup();
    const empty = { suggestions: [], uncoveredCodes: [], discarded: 0 };
    expect(await getPlanSuggestions(audits, { actor: lead, auditId })).toEqual({
      ok: true,
      value: empty,
    });
    const suggested = await suggest();

    expect(await getPlanSuggestions(audits, { actor: head, auditId })).toEqual(suggested);
    expect(audits.advisor.requests).toHaveLength(1);
  });

  it('leaves the previous proposal behind when there is a new one (D14)', async () => {
    const { suggest, audits, auditId, lead } = await setup();
    await suggest();
    const last = await suggest();

    expect(await getPlanSuggestions(audits, { actor: lead, auditId })).toEqual(last);
    expect(audits.store.proposals).toHaveLength(2);
  });

  it('leaves out what is about a norm the audit no longer has', async () => {
    const { suggest, audits, auditId, head } = await setup();
    await suggest();
    await changeAuditRegulations(audits, { actor: head, auditId, add: [decree1083], remove: [] });
    await changeAuditRegulations(audits, { actor: head, auditId, add: [], remove: [law87] });

    const found = await getPlanSuggestions(audits, { actor: head, auditId });

    if (!found.ok) throw new Error(found.error);
    expect(found.value.suggestions.map((s) => s.field)).toEqual([
      'resources',
      'risksAndOpportunities',
    ]);
  });

  it('has none once the plan is approved (CA10)', async () => {
    const { suggest, audits, entityId, auditId, lead } = await setup();
    await suggest();
    await audits.audits.updateProgress(entityId, auditId, (n) => completeStep(n, 'plan'));

    expect(await getPlanSuggestions(audits, { actor: lead, auditId })).toEqual({
      ok: false,
      error: 'plan_approved',
    });
  });

  it('never touches the plan that was saved (CA6)', async () => {
    const { suggest, audits, auditId, lead } = await setup();
    const before = structuredClone(audits.store.plans);
    await suggest();

    expect(audits.store.plans).toEqual(before);
    const saved = await saveAuditPlan(audits, {
      actor: lead,
      auditId,
      revision: 1,
      content: readyPlan,
    });
    expect(saved).toEqual({ ok: true, value: { changed: false } });
  });
});
