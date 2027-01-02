import { newId } from '@app/kernel/id';
import { describe, expect, it } from 'vitest';
import {
  annulFormTemplateVersion,
  type AnnulFormTemplateVersionInput,
} from './annul-form-template-version.ts';
import { getEffectiveFormTemplateVersion } from './get-effective-form-template-version.ts';
import { createFormTemplateFixture } from './testing/form-template-fixture.ts';

async function setup() {
  const fixture = await createFormTemplateFixture();
  const first = await fixture.planted({ formVersion: '01', effectiveFrom: '2023-01-15' });
  const last = await fixture.planted();
  return {
    ...fixture,
    first,
    last,
    annul: (versionId: string, overrides: Partial<AnnulFormTemplateVersionInput> = {}) =>
      annulFormTemplateVersion(fixture.deps, {
        actor: fixture.head,
        versionId,
        note: ' Archivo equivocado ',
        ...overrides,
      }),
    effective: async () =>
      (
        await getEffectiveFormTemplateVersion(fixture.deps, {
          entityId: fixture.entityId,
          code: 'FO-EM-05',
          on: '2026-06-15',
        })
      )?.id,
    annulled: () => fixture.entries().filter((e) => e.action === 'platform:form_template:annulled'),
  };
}

describe('annulFormTemplateVersion', () => {
  it('leaves the previous version governing and lets the same number in again (CA7)', async () => {
    const { annul, first, last, effective, planted, templates, head, annulled } = await setup();

    expect(await annul(last)).toEqual({ ok: true, value: { versionId: last, code: 'FO-EM-05' } });

    expect(await effective()).toBe(first);
    expect(templates.store.annulments).toMatchObject([
      {
        versionId: last,
        annulledBy: head.displayName,
        annulledByUserId: head.userId,
        note: 'Archivo equivocado',
      },
    ]);
    expect(annulled()).toMatchObject([
      { recordedBy: head.userId, subject: { type: 'form_template_version', id: last } },
    ]);
    const corrected = await planted();
    expect(await effective()).toBe(corrected);
  });

  it('refuses a version that is not the last live one', async () => {
    const { annul, first, last, templates, annulled } = await setup();

    expect(await annul(first)).toEqual({ ok: false, error: 'not_latest' });
    expect(templates.store.annulments).toEqual([]);
    expect(annulled()).toEqual([]);
    await annul(last);
    expect((await annul(first)).ok).toBe(true);
  });

  it('records nothing when the store refused it and it is the last one again', async () => {
    const { deps, head, last, annulled, effective } = await setup();

    const result = await annulFormTemplateVersion(
      { ...deps, templates: { ...deps.templates, saveAnnulment: () => Promise.resolve(false) } },
      { actor: head, versionId: last, note: 'Archivo equivocado' },
    );

    expect(result).toEqual({ ok: false, error: 'not_latest' });
    expect(annulled()).toEqual([]);
    expect(await effective()).toBe(last);
  });

  it('repeats without a second annulment and completes the missing entry (CA11)', async () => {
    const { annul, last, templates, annulled, team } = await setup();
    const first = await annul(last);
    team.platform.store.activityEntries.length = 0;

    expect(await annul(last, { note: 'Otro motivo' })).toEqual(first);
    await annul(last);

    expect(templates.store.annulments.map((a) => a.note)).toEqual(['Archivo equivocado']);
    expect(annulled()).toHaveLength(1);
  });

  it('answers the annulment another head stored first, without signing it twice (CA11)', async () => {
    const { annul, last, templates, annulled, team, entityId } = await setup();
    const colleague = await team.plantMember(entityId, 'Jefe de Control', 'encargado');

    const both = await Promise.all([annul(last), annul(last, { actor: colleague })]);

    expect(both.every((r) => r.ok)).toBe(true);
    expect(templates.store.annulments).toHaveLength(1);
    expect(annulled()).toHaveLength(1);
  });

  it('does not find the version of another entity, nor one that does not exist (CA3)', async () => {
    const { annul, last, otherHead, templates } = await setup();
    const notFound = { ok: false, error: 'version_not_found' };

    expect(await annul(last, { actor: otherHead })).toEqual(notFound);
    expect(await annul(newId())).toEqual(notFound);
    expect(await annul('no-uuid')).toEqual(notFound);
    expect(templates.store.annulments).toEqual([]);
  });

  it('is only for who may annul forms (CA1) and asks for a reason', async () => {
    const { annul, last, withoutForms } = await setup();

    for (const actor of withoutForms) {
      expect(await annul(last, { actor })).toEqual({ ok: false, error: 'forbidden' });
    }
    expect(await annul(last, { note: '  ' })).toEqual({ ok: false, error: 'invalid_note' });
    expect(await annul(last, { note: 'x'.repeat(501) })).toEqual({
      ok: false,
      error: 'invalid_note',
    });
  });
});
