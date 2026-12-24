import { newId } from '@app/kernel/id';
import { describe, expect, it } from 'vitest';
import {
  annulEntityDocumentEvent,
  type AnnulEntityDocumentEventInput,
} from './annul-entity-document-event.ts';
import {
  createInMemoryRegulations,
  documentActions,
  layoutBytes,
  plantHead,
  procedureLines,
} from './testing/index.ts';

async function setup() {
  const regulations = createInMemoryRegulations();
  const head = plantHead(regulations);
  const actions = documentActions(regulations, head);
  const first = await actions.planted();
  const last = await actions.planted({
    bytes: layoutBytes(procedureLines.slice(0, 2)),
    effectiveFrom: '2025-01-01',
  });
  return {
    regulations,
    head,
    first,
    last,
    ...actions,
    annul: (
      event: AnnulEntityDocumentEventInput['event'],
      overrides: Partial<AnnulEntityDocumentEventInput> = {},
    ) =>
      annulEntityDocumentEvent(regulations.deps, {
        actor: head,
        event,
        note: ' Fecha equivocada ',
        ...overrides,
      }),
    effective: async (asOf = '2026-12-31') =>
      (await regulations.deps.documents.catalogEntries({ entityId: head.entityId, asOf })).length,
    annulled: () => regulations.activityOf('regulations:document:annulled'),
  };
}

const version = (id: string) => ({ type: 'version', id }) as const;

describe('annulEntityDocumentEvent', () => {
  it('gives back the previous version, signed and with its reason (CA9, CA12)', async () => {
    const { regulations, head, first, last, annul, effective, annulled } = await setup();
    expect(await effective()).toBe(1);

    expect(await annul(version(last))).toEqual({ ok: true, value: { code: 'PR-EM-01' } });

    expect(await effective()).toBe(4);
    expect(regulations.store.entityAnnulments).toMatchObject([
      {
        event: version(last),
        annulledBy: head.displayName,
        annulledByUserId: head.userId,
        note: 'Fecha equivocada',
      },
    ]);
    expect(annulled()).toMatchObject([
      { recordedBy: head.userId, subject: { type: 'entity_document_version', id: last } },
    ]);
    expect((await annul(version(first))).ok).toBe(true);
    expect(await effective()).toBe(0);
  });

  it('takes back a retirement, and only then the version before it', async () => {
    const { last, retire, annul, effective, annulled } = await setup();
    const retired = await retire({ retiredFrom: '2026-01-01' });
    if (!retired.ok) throw new Error(retired.error);
    const retirement = { type: 'retirement', id: retired.value.retirementId } as const;
    expect(await effective()).toBe(0);

    expect(await annul(version(last))).toEqual({ ok: false, error: 'not_latest' });
    expect((await annul(retirement)).ok).toBe(true);

    expect(await effective()).toBe(1);
    expect(annulled()).toMatchObject([
      { subject: { type: 'entity_document_retirement', id: retirement.id } },
    ]);
    expect((await retire({ retiredFrom: '2026-01-01' })).ok).toBe(true);
  });

  it('refuses what is not the last live event', async () => {
    const { regulations, first, annul } = await setup();

    expect(await annul(version(first))).toEqual({ ok: false, error: 'not_latest' });
    expect(regulations.store.entityAnnulments).toEqual([]);
  });

  it('repeats without a second annulment and completes the missing entry (CA11)', async () => {
    const { regulations, last, annul, annulled } = await setup();
    regulations.activityLogFails();
    await expect(annul(version(last))).rejects.toThrow('activity log down');

    expect((await annul(version(last), { note: 'Otro' })).ok).toBe(true);
    await annul(version(last));

    expect(regulations.store.entityAnnulments.map((a) => a.note)).toEqual(['Fecha equivocada']);
    expect(annulled()).toHaveLength(1);
  });

  it('does not find the event of another entity, nor one that does not exist (CA3)', async () => {
    const { regulations, last, annul } = await setup();
    const notFound = { ok: false, error: 'event_not_found' };

    expect(await annul(version(last), { actor: plantHead(regulations) })).toEqual(notFound);
    expect(await annul(version(newId()))).toEqual(notFound);
    expect(await annul({ type: 'retirement', id: last })).toEqual(notFound);
  });

  it('is only for who may annul documents (CA1) and asks for a reason', async () => {
    const { head, last, annul } = await setup();
    const actor = { ...head, capabilities: ['regulations:document:register'] };

    expect(await annul(version(last), { actor })).toEqual({ ok: false, error: 'forbidden' });
    expect(await annul(version(last), { note: ' ' })).toEqual({ ok: false, error: 'invalid_note' });
  });
});
