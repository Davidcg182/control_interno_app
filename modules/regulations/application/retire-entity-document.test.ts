import { newId } from '@app/kernel/id';
import { describe, expect, it } from 'vitest';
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
  await actions.planted();
  return {
    regulations,
    head,
    ...actions,
    retired: () => regulations.activityOf('regulations:document:retired'),
  };
}

describe('retireEntityDocument', () => {
  it('records the retirement, signed, once although repeated (CA11, CA12)', async () => {
    const { regulations, head, retire, retired } = await setup();
    const retirementId = newId();
    regulations.activityLogFails();
    await expect(retire({ retirementId })).rejects.toThrow('activity log down');

    const expected = {
      ok: true,
      value: { retirementId, code: 'PR-EM-01', retiredFrom: '2026-12-15' },
    };
    expect(await retire({ retirementId })).toEqual(expected);
    expect(await retire({ retirementId })).toEqual(expected);
    expect(await retire()).toEqual(expected);

    expect(regulations.store.entityRetirements).toEqual([
      {
        id: retirementId,
        entityId: head.entityId,
        sourceId: regulations.store.entityDocuments[0]?.id,
        retiredFrom: '2026-12-15',
        retiredBy: head.displayName,
        retiredByUserId: head.userId,
        note: 'Reemplazado por otro procedimiento',
      },
    ]);
    expect(retired()).toMatchObject([
      { id: retirementId, subject: { type: 'entity_document_retirement', id: retirementId } },
    ]);
  });

  it('is only for who may retire documents (CA1)', async () => {
    const { regulations, head, retire } = await setup();
    const actor = { ...head, capabilities: ['regulations:document:read'] };

    expect(await retire({ actor })).toEqual({ ok: false, error: 'forbidden' });
    expect(regulations.store.entityRetirements).toEqual([]);
  });

  it('only finds the document within its entity (CA3)', async () => {
    const { regulations, retire } = await setup();
    const notFound = { ok: false, error: 'document_not_found' };

    expect(await retire({ actor: plantHead(regulations) })).toEqual(notFound);
    expect(await retire({ code: 'PR-EM-99' })).toEqual(notFound);
  });

  it('refuses a second retirement, or one not after the version', async () => {
    const { retire } = await setup();

    expect(await retire({ retiredFrom: '2024-09-09' })).toEqual({
      ok: false,
      error: 'retired_from_not_after_current',
    });
    await retire();
    expect(await retire({ retiredFrom: '2027-01-01' })).toEqual({
      ok: false,
      error: 'already_retired',
    });
  });

  it('lets a later registration make the document effective again, never an earlier one', async () => {
    const { register, retire } = await setup();
    await retire();
    const bytes = layoutBytes(procedureLines.slice(0, 2));

    expect(await register({ bytes, effectiveFrom: '2026-12-15' })).toEqual({
      ok: false,
      error: 'effective_from_not_after_current',
    });
    expect(await register({ bytes, effectiveFrom: '2027-01-01' })).toMatchObject({
      ok: true,
      value: { status: 'created' },
    });
  });
});
