import { newId } from '@app/kernel/id';
import { describe, expect, it } from 'vitest';
import { registerEntityDocument } from './register-entity-document.ts';
import { retireEntityDocument } from './retire-entity-document.ts';
import {
  createInMemoryRegulations,
  layoutBytes,
  procedureLines,
  testDocuments,
} from './testing/index.ts';

async function setup() {
  const regulations = createInMemoryRegulations();
  const entityId = newId();
  const register = (input: Partial<Parameters<typeof registerEntityDocument>[1]> = {}) =>
    registerEntityDocument(regulations.deps, {
      entityId,
      ...testDocuments.procedure,
      bytes: layoutBytes(procedureLines),
      ...input,
    });
  const registered = await register();
  if (!registered.ok) throw new Error(registered.error);
  const retire = (input: Partial<Parameters<typeof retireEntityDocument>[1]> = {}) =>
    retireEntityDocument(regulations.deps, {
      entityId,
      code: 'PR-EM-01',
      retiredFrom: '2026-12-15',
      retiredBy: 'Operador',
      note: 'Reemplazado por otro procedimiento',
      ...input,
    });
  return { regulations, entityId, register, retire };
}

describe('retireEntityDocument', () => {
  it('records the retirement of the entity document, once (CA6)', async () => {
    const { regulations, entityId, retire } = await setup();

    expect(await retire()).toEqual({
      ok: true,
      value: { code: 'PR-EM-01', retiredFrom: '2026-12-15', created: true },
    });
    expect(await retire()).toMatchObject({ ok: true, value: { created: false } });
    expect(regulations.store.entityRetirements).toEqual([
      {
        entityId,
        sourceId: regulations.store.entityDocuments[0]?.id,
        retiredFrom: '2026-12-15',
        retiredBy: 'Operador',
        note: 'Reemplazado por otro procedimiento',
      },
    ]);
  });

  it('only finds the document within its entity', async () => {
    const { retire } = await setup();

    expect(await retire({ entityId: newId() })).toEqual({ ok: false, error: 'document_not_found' });
    expect(await retire({ code: 'PR-EM-99' })).toEqual({ ok: false, error: 'document_not_found' });
  });

  it('lets a later registration make the document effective again, never an earlier one', async () => {
    const { register, retire } = await setup();
    await retire();
    const newText = layoutBytes(procedureLines.slice(0, 2));

    expect(await register({ bytes: newText, effectiveFrom: '2026-12-15' })).toEqual({
      ok: false,
      error: 'effective_from_not_after_current',
    });
    expect(await register({ bytes: newText, effectiveFrom: '2027-01-01' })).toMatchObject({
      ok: true,
      value: { status: 'created' },
    });
  });
});
