import { describe, expect, it } from 'vitest';
import { annulFormTemplateVersion } from './annul-form-template-version.ts';
import { listFormTemplates } from './list-form-templates.ts';
import { createFormTemplateFixture } from './testing/form-template-fixture.ts';

describe('listFormTemplates', () => {
  it('gives each form with the state of its versions today, the newest first (CA6)', async () => {
    const { deps, planted, head } = await createFormTemplateFixture();
    await planted({ formVersion: '01', effectiveFrom: '2023-01-15', title: 'Informe viejo' });
    const current = await planted({ effectiveFrom: '2026-06-15' });
    await planted({ formVersion: '03', effectiveFrom: '2026-06-16' });
    const annulled = await planted({ formVersion: '04', effectiveFrom: '2026-12-01' });
    await annulFormTemplateVersion(deps, { actor: head, versionId: annulled, note: 'Error' });
    await planted({ code: 'FO-DE-01', effectiveFrom: '2027-01-01', title: 'Programa' });

    const listed = await listFormTemplates(deps, { actor: head });

    if (!listed.ok) throw new Error(listed.error);
    expect(
      listed.value.formTemplates.map((form) => ({
        code: form.code,
        title: form.title,
        versions: form.versions.map((v) => [v.formVersion, v.status, v.annullable]),
      })),
    ).toEqual([
      { code: 'FO-DE-01', title: 'Programa', versions: [['02', 'scheduled', true]] },
      {
        code: 'FO-EM-05',
        title: 'Informe de auditoría',
        versions: [
          ['04', 'annulled', false],
          ['03', 'scheduled', true],
          ['02', 'effective', false],
          ['01', 'superseded', false],
        ],
      },
    ]);
    expect(listed.value.formTemplates[1]?.versions[2]).toEqual({
      versionId: current,
      formVersion: '02',
      title: 'Informe de auditoría',
      effectiveFrom: '2026-06-15',
      status: 'effective',
      annullable: false,
      sourceFile: 'FO-EM-05.docx',
      registeredBy: head.displayName,
      annulment: null,
    });
    expect(listed.value.formTemplates[1]?.versions[0]?.annulment).toEqual({
      annulledBy: head.displayName,
      note: 'Error',
    });
  });

  it('gives nothing of another entity (CA3) nor to who may not read forms (CA1)', async () => {
    const { deps, planted, otherHead, withoutForms } = await createFormTemplateFixture();
    await planted();

    expect(await listFormTemplates(deps, { actor: otherHead })).toMatchObject({
      ok: true,
      value: { formTemplates: [] },
    });
    for (const actor of withoutForms) {
      expect(await listFormTemplates(deps, { actor })).toEqual({ ok: false, error: 'forbidden' });
    }
  });

  it('offers the base form of each document the app fills (CA5)', async () => {
    const { deps, head } = await createFormTemplateFixture();

    expect(await listFormTemplates(deps, { actor: head })).toMatchObject({
      ok: true,
      value: { baseForms: [{ code: 'FO-EM-03', title: 'Plan de auditoría' }] },
    });
  });
});
