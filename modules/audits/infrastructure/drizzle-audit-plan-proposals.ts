import { type Database, withEntityContext } from '@app/database/client';
import { err, ok } from '@app/kernel/result';
import { and, count, desc, eq, gte, type SQL } from 'drizzle-orm';
import type { AuditPlanProposals, PlanProposalRecord } from '../application/index.ts';
import { auditPlanProposals, auditPlanSuggestionDecisions } from './audits.schema.ts';
import { lockAudit, type Transaction } from './lock-audit.ts';

const ofAudit = (entityId: string, auditId: string) =>
  and(eq(auditPlanProposals.entityId, entityId), eq(auditPlanProposals.auditId, auditId));

// The most recent one that matches, with what was decided of it.
async function proposalOf(
  tx: Transaction,
  entityId: string,
  where: SQL | undefined,
): Promise<PlanProposalRecord | null> {
  const [found] = await tx
    .select({
      id: auditPlanProposals.id,
      requestedBy: auditPlanProposals.requestedBy,
      suggestions: auditPlanProposals.suggestions,
      uncoveredCodes: auditPlanProposals.uncoveredCodes,
      discarded: auditPlanProposals.discarded,
    })
    .from(auditPlanProposals)
    .where(where)
    .orderBy(desc(auditPlanProposals.createdAt), desc(auditPlanProposals.id))
    .limit(1);
  if (!found) return null;
  const decisions = await tx
    .select({
      suggestionId: auditPlanSuggestionDecisions.suggestionId,
      decision: auditPlanSuggestionDecisions.decision,
      entryId: auditPlanSuggestionDecisions.entryId,
      decidedBy: auditPlanSuggestionDecisions.decidedBy,
    })
    .from(auditPlanSuggestionDecisions)
    .where(
      and(
        eq(auditPlanSuggestionDecisions.entityId, entityId),
        eq(auditPlanSuggestionDecisions.proposalId, found.id),
      ),
    );
  return { ...found, decisions };
}

export const latestProposalOf = (tx: Transaction, entityId: string, auditId: string) =>
  proposalOf(tx, entityId, ofAudit(entityId, auditId));

export function createDrizzleAuditPlanProposals(db: Database): AuditPlanProposals {
  return {
    save: async (proposal) => {
      await withEntityContext(db, proposal.entityId, (tx) =>
        tx
          .insert(auditPlanProposals)
          .values({ ...proposal, uncoveredCodes: [...proposal.uncoveredCodes] })
          .onConflictDoNothing({ target: auditPlanProposals.id }),
      );
    },
    find: (entityId, auditId, proposalId) =>
      withEntityContext(db, entityId, (tx) =>
        proposalOf(
          tx,
          entityId,
          and(ofAudit(entityId, auditId), eq(auditPlanProposals.id, proposalId)),
        ),
      ),
    latest: (entityId, auditId) =>
      withEntityContext(db, entityId, (tx) => latestProposalOf(tx, entityId, auditId)),
    countSince: async (entityId, auditId, since) => {
      const [counted] = await withEntityContext(db, entityId, (tx) =>
        tx
          .select({ n: count() })
          .from(auditPlanProposals)
          .where(and(ofAudit(entityId, auditId), gte(auditPlanProposals.createdAt, since))),
      );
      return counted?.n ?? 0;
    },
    reject: (entityId, auditId, { suggestionId, entryId, userId }) =>
      withEntityContext(db, entityId, async (tx) => {
        if (!(await lockAudit(tx, entityId, auditId))) return err('not_found');
        const proposal = await latestProposalOf(tx, entityId, auditId);
        if (!proposal?.suggestions.some((s) => s.id === suggestionId)) return err('not_found');
        const proposalId = proposal.id;
        const decided = proposal.decisions.find((d) => d.suggestionId === suggestionId);
        if (decided) {
          return decided.decision === 'rejected'
            ? ok({ proposalId, rejection: decided })
            : err('suggestion_decided');
        }
        const rejection = {
          suggestionId,
          decision: 'rejected' as const,
          entryId,
          decidedBy: userId,
        };
        await tx
          .insert(auditPlanSuggestionDecisions)
          .values({ ...rejection, entityId, proposalId });
        return ok({ proposalId, rejection });
      }),
  };
}
