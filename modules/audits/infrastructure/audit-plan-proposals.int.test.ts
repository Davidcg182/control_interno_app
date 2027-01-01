import { withEntityContext } from '@app/database/client';
import { newEntityId, ownerPool, runtimeDatabase } from '@app/database/testing';
import { newId } from '@app/kernel/id';
import { err, ok } from '@app/kernel/result';
import { afterAll, describe, expect, it } from 'vitest';
import type { AuditPlanState, NewPlanProposal } from '../application/index.ts';
import { Audit } from '../domain/audit.ts';
import { leadOf } from '../domain/audit-participant.ts';
import { emptyAuditPlan } from '../domain/audit-plan.ts';
import type { PlanSuggestion } from '../domain/plan-suggestions.ts';
import { auditPlanProposals, auditPlanSuggestionDecisions } from './audits.schema.ts';
import { createDrizzleAuditPlanProposals } from './drizzle-audit-plan-proposals.ts';
import { createDrizzleAuditRepository } from './drizzle-audit-repository.ts';

const { db, close } = runtimeDatabase();
const owner = ownerPool();
const repository = createDrizzleAuditRepository(db);
const proposals = createDrizzleAuditPlanProposals(db);

afterAll(async () => {
  await close();
  await owner.end();
});

type Use = { suggestionId: string; decision: 'applied' | 'edited'; entryId: string };

async function setup() {
  const entityId = newEntityId();
  const userId = newId();
  const audit = Audit.create({ id: newId(), entityId, title: 'Contratación' });
  if (!audit.ok) throw new Error(audit.error);
  const auditId = audit.value.id;
  await repository.create(audit.value, leadOf(audit.value, userId));
  const write = (scope: string, decisions: Use[], seen?: (state: AuditPlanState) => void) =>
    repository.updatePlan(
      entityId,
      auditId,
      { planId: newId(), changeId: newId(), userId },
      (state) => {
        seen?.(state);
        const revision = (state.plan?.revision ?? 0) + 1;
        return ok({ changed: true, revision, content: { ...emptyAuditPlan, scope }, decisions });
      },
    );
  await write('a', []);
  const plan = await repository.findPlan(entityId, auditId);
  if (!plan) throw new Error('No plan');

  const proposal = (changes: Partial<NewPlanProposal> = {}): NewPlanProposal => ({
    id: newId(),
    entityId,
    auditId,
    planId: plan.id,
    planRevision: 1,
    requestedBy: userId,
    model: 'a-model',
    promptVersion: 'v1',
    suggestions: [resources(), criterion()],
    uncoveredCodes: ['DEC-1083-2015'],
    discarded: 2,
    ...changes,
  });
  const keep = async (changes: Partial<NewPlanProposal> = {}) => {
    const kept = proposal(changes);
    await proposals.save(kept);
    const [first, second] = kept.suggestions as [PlanSuggestion, PlanSuggestion];
    return { kept, first, second };
  };
  const reject = (suggestionId: string, entity = entityId) =>
    proposals.reject(entity, auditId, { suggestionId, entryId: newId(), userId });
  return { entityId, auditId, userId, write, proposal, keep, reject };
}

const resources = (): PlanSuggestion => ({
  id: newId(),
  field: 'resources',
  text: 'Humanos\n- «Auditor» 🙂',
});
const criterion = (): PlanSuggestion => ({
  id: newId(),
  field: 'criteria',
  regulationCode: 'LEY-87-1993',
  text: 'art. 12: Se verificará',
  citation: { passageId: newId(), versionId: newId(), label: 'Ley 87 de 1993', quote: 'Velar' },
});

const use = ({ id }: PlanSuggestion, decision: Use['decision'] = 'applied'): Use => ({
  suggestionId: id,
  decision,
  entryId: newId(),
});

const decisionRows = async (proposalId: string) =>
  (
    await owner.query<{ suggestion_id: string; decision: string }>(
      'select suggestion_id, decision from audit_plan_suggestion_decisions where proposal_id = $1',
      [proposalId],
    )
  ).rows;

describe('the proposals of a plan', () => {
  it('are kept once and read back the same, the last one first (CA8, CA9)', async () => {
    const { entityId, auditId, userId, keep } = await setup();
    expect(await proposals.latest(entityId, auditId)).toBeNull();
    const { kept } = await keep();
    await proposals.save({ ...kept, discarded: 9 });
    const record = {
      id: kept.id,
      requestedBy: userId,
      suggestions: kept.suggestions,
      uncoveredCodes: ['DEC-1083-2015'],
      discarded: 2,
      decisions: [],
    };

    expect(await proposals.latest(entityId, auditId)).toEqual(record);
    const { kept: later } = await keep();
    expect((await proposals.latest(entityId, auditId))?.id).toBe(later.id);
    expect(await proposals.find(entityId, auditId, kept.id)).toEqual(record);
  });

  it('are counted from a moment on', async () => {
    const { entityId, auditId, keep } = await setup();
    await keep();
    await keep();

    const count = (since: number) => proposals.countSince(entityId, auditId, new Date(since));
    expect(await count(Date.now() - 3_600_000)).toBe(2);
    expect(await count(Date.now() + 3_600_000)).toBe(0);
  });

  it('cannot belong to a plan nor to an audit of another entity', async () => {
    const one = await setup();
    const other = await setup();

    await expect(
      proposals.save(one.proposal({ planId: other.proposal().planId })),
    ).rejects.toMatchObject({ cause: { constraint: 'audit_plan_proposals_plan_fk' } });
    await expect(proposals.save(one.proposal({ entityId: other.entityId }))).rejects.toMatchObject({
      cause: { code: '23503' },
    });
  });
});

describe('the decisions on a proposal', () => {
  it('are kept with the plan, and read with who decided (CA7)', async () => {
    const { entityId, auditId, userId, keep, write } = await setup();
    const { kept, first } = await keep();
    const used = use(first, 'edited');
    let seen: AuditPlanState | undefined;

    const saved = await write('b', [used], (state) => (seen = state));

    expect(seen?.proposal).toMatchObject({ id: kept.id, decisions: [] });
    const decisions = [{ ...used, decidedBy: userId }];
    expect(saved).toMatchObject({ ok: true, value: { proposal: { id: kept.id, decisions } } });
    expect(await proposals.latest(entityId, auditId)).toMatchObject({ decisions });
  });

  it('are kept with the plan or not at all', async () => {
    const { entityId, auditId, keep, write } = await setup();
    const { kept, first } = await keep();

    await expect(write('b', [use(first), use(first)])).rejects.toMatchObject({
      cause: { constraint: 'audit_plan_suggestion_decisions_pkey' },
    });

    expect(await decisionRows(kept.id)).toEqual([]);
    expect((await repository.findPlan(entityId, auditId))?.content.scope).toBe('a');
  });

  it('reject only what waits in the last proposal, and once', async () => {
    const { keep, write, reject, userId } = await setup();
    const { first: old } = await keep();
    const { kept, first, second } = await keep();
    await write('b', [use(first)]);

    const rejected = await reject(second.id);

    expect(rejected).toEqual({
      ok: true,
      value: {
        proposalId: kept.id,
        rejection: {
          suggestionId: second.id,
          decision: 'rejected',
          entryId: expect.any(String) as string,
          decidedBy: userId,
        },
      },
    });
    expect(await reject(second.id)).toEqual(rejected);
    expect(await reject(first.id)).toEqual(err('suggestion_decided'));
    for (const id of [old.id, newId()]) expect(await reject(id)).toEqual(err('not_found'));
    expect(await decisionRows(kept.id)).toHaveLength(2);
  });

  it('leave one when a suggestion is used and rejected at the same time', async () => {
    const { keep, reject, write, entityId, auditId } = await setup();
    for (let i = 0; i < 5; i++) {
      const { kept, first } = await keep();
      const save = repository.updatePlan(
        entityId,
        auditId,
        { planId: newId(), changeId: newId(), userId: newId() },
        ({ plan, proposal }) =>
          ok({
            changed: false,
            revision: plan?.revision ?? 0,
            content: emptyAuditPlan,
            decisions: proposal?.decisions.length ? [] : [use(first)],
          }),
      );

      await Promise.all([save, reject(first.id), reject(first.id)]);

      expect(await decisionRows(kept.id)).toHaveLength(1);
    }
    await write('b', []);
  });
});

describe('isolation and permanence', () => {
  it('shows and decides nothing from another entity, also without a filter (CA10)', async () => {
    const { entityId, auditId, keep, reject } = await setup();
    const other = newEntityId();
    const { kept, first, second } = await keep();
    await reject(second.id);

    expect(await proposals.latest(other, auditId)).toBeNull();
    expect(await proposals.find(other, auditId, kept.id)).toBeNull();
    expect(await proposals.countSince(other, auditId, new Date(0))).toBe(0);
    expect(await reject(first.id, other)).toEqual(err('not_found'));
    const rowsFrom = (entity: string) =>
      withEntityContext(db, entity, async (tx) => [
        (await tx.select().from(auditPlanProposals)).length,
        (await tx.select().from(auditPlanSuggestionDecisions)).length,
      ]);
    expect(await rowsFrom(other)).toEqual([0, 0]);
    expect(await rowsFrom(entityId)).toEqual([1, 1]);
  });

  it.each([
    ['audit_plan_proposals', 'discarded = 0'],
    ['audit_plan_suggestion_decisions', `decision = 'applied'`],
  ])('never changes nor deletes a row of %s', async (table, change) => {
    const { entityId, keep, reject } = await setup();
    const { first } = await keep();
    await reject(first.id);

    for (const statement of [`update ${table} set ${change}`, `delete from ${table}`]) {
      await expect(
        withEntityContext(db, entityId, (tx) => tx.execute(statement)),
      ).rejects.toMatchObject({ cause: { code: '42501' } });
      await expect(owner.query(`${statement} where entity_id = $1`, [entityId])).rejects.toThrow();
    }
    await expect(owner.query(`truncate ${table} cascade`)).rejects.toThrow();
  });
});
