import { type Database, type EntityTransaction, withEntityContext } from '@app/database/client';
import { and, desc, eq, inArray, lt, ne, or, sql } from 'drizzle-orm';
import {
  type EmailClaim,
  type EmailDeliveryDraft,
  type EmailDeliveryRepository,
  type InvitationDelivery,
  staleClaimMinutes,
} from '../application/index.ts';
import { emailDeliveries } from './platform.schema.ts';

const keyOf = (draft: EmailDeliveryDraft) =>
  draft.kind === 'invitation'
    ? and(eq(emailDeliveries.entityId, draft.entityId), eq(emailDeliveries.id, draft.id))
    : and(
        eq(emailDeliveries.entityId, draft.entityId),
        eq(emailDeliveries.reminderId, draft.reminderId),
        eq(emailDeliveries.notice, draft.notice),
        eq(emailDeliveries.dueOn, draft.dueOn),
      );

const reclaimable = or(
  eq(emailDeliveries.status, 'failed'),
  and(
    eq(emailDeliveries.status, 'pending'),
    lt(emailDeliveries.updatedAt, sql`now() - make_interval(mins => ${staleClaimMinutes})`),
  ),
);

async function claimIn(tx: EntityTransaction, draft: EmailDeliveryDraft): Promise<EmailClaim> {
  const { id, entityId, userId, kind } = draft;
  const reminder =
    draft.kind === 'reminder'
      ? { reminderId: draft.reminderId, notice: draft.notice, dueOn: draft.dueOn }
      : {};
  const inserted = await tx
    .insert(emailDeliveries)
    .values({ id, entityId, userId, kind, status: 'pending', ...reminder })
    .onConflictDoNothing()
    .returning({ id: emailDeliveries.id });
  if (inserted[0]) return { claimed: true, id: inserted[0].id };
  // Under READ COMMITTED a concurrent claimer waits for the row lock and then no longer matches.
  const reclaimed = await tx
    .update(emailDeliveries)
    .set({ status: 'pending', failureCode: null, updatedAt: sql`now()` })
    .where(and(keyOf(draft), reclaimable))
    .returning({ id: emailDeliveries.id });
  if (reclaimed[0]) return { claimed: true, id: reclaimed[0].id };
  const [existing] = await tx
    .select({ id: emailDeliveries.id, status: emailDeliveries.status })
    .from(emailDeliveries)
    .where(keyOf(draft));
  if (!existing) throw new Error('The email delivery collided with another key');
  return { claimed: false, ...existing };
}

export function createDrizzleEmailDeliveryRepository(db: Database): EmailDeliveryRepository {
  return {
    claim: (draft) => withEntityContext(db, draft.entityId, (tx) => claimIn(tx, draft)),
    settle: (entityId, id, outcome) =>
      withEntityContext(db, entityId, async (tx) => {
        await tx
          .update(emailDeliveries)
          .set({
            status: outcome.status,
            failureCode: outcome.status === 'failed' ? outcome.failureCode : null,
            updatedAt: sql`now()`,
          })
          .where(
            and(
              eq(emailDeliveries.entityId, entityId),
              eq(emailDeliveries.id, id),
              eq(emailDeliveries.status, 'pending'),
            ),
          );
      }),
    expireInvitations: (entityId, userId, exceptId) =>
      withEntityContext(db, entityId, async (tx) => {
        await tx
          .update(emailDeliveries)
          .set({ status: 'expired', updatedAt: sql`now()` })
          .where(
            and(
              eq(emailDeliveries.entityId, entityId),
              eq(emailDeliveries.userId, userId),
              eq(emailDeliveries.kind, 'invitation'),
              ne(emailDeliveries.id, exceptId),
              inArray(emailDeliveries.status, ['pending', 'sent', 'failed']),
            ),
          );
      }),
    latestInvitations: (entityId) =>
      withEntityContext(db, entityId, (tx): Promise<InvitationDelivery[]> =>
        tx
          .selectDistinctOn([emailDeliveries.userId], {
            userId: emailDeliveries.userId,
            deliveryId: emailDeliveries.id,
            status: emailDeliveries.status,
            createdAt: emailDeliveries.createdAt,
          })
          .from(emailDeliveries)
          .where(
            and(eq(emailDeliveries.entityId, entityId), eq(emailDeliveries.kind, 'invitation')),
          )
          .orderBy(
            emailDeliveries.userId,
            desc(emailDeliveries.createdAt),
            desc(emailDeliveries.id),
          ),
      ),
  };
}
