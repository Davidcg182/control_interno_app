import { newId } from '@app/kernel/id';
import { describe, expect, it } from 'vitest';
import { downloadChecklist, type DownloadChecklistInput } from './download-checklist.ts';
import { getChecklistForm } from './get-checklist-form.ts';
import type { AuditActor } from './actor.ts';
import { article2, manual, plantChecklist } from './testing/checklist-fixture.ts';
import { plantAuditor, plantHead } from './testing/in-memory-audits.ts';

async function setup() {
  const list = await plantChecklist();
  const { audits, lead, auditId, entityId } = list;
  const { store } = audits.formsFake;
  store.rendered.length = 0;
  return {
    ...list,
    download: (overrides: Partial<DownloadChecklistInput> = {}) =>
      downloadChecklist(audits, { actor: lead, auditId, output: 'docx', ...overrides }),
    form: (actor: AuditActor = lead) => getChecklistForm(audits, { actor, auditId }),
    values: () => store.rendered.at(-1)?.values,
    plantOfficial: (formVersion: string, effectiveFrom = '2026-01-01') =>
      audits.formsFake.plantVersion({ entityId, code: 'FO-EM-04', formVersion, effectiveFrom }),
    pinned: () => audits.store.formVersions.filter((v) => v.formCode === 'FO-EM-04'),
    nameOf: (actor: AuditActor) =>
      audits.store.members.find((m) => m.userId === actor.userId)?.displayName,
  };
}

// The rows of a phase as the form has them: the first one opens it, and the last ones are blank.
const rows = (questions: string[], length: number) =>
  Array.from({ length }, (_, i) => ({ startsPhase: i === 0, question: questions[i] ?? '' }));

describe('what the checklist says (CA11)', () => {
  it('has the data of the approved plan and each question in its phase', async () => {
    const s = await setup();
    await s.plant({ question: 'P1' });
    await s.plant({ question: 'P2', criterion: null });
    await s.plant({ question: 'V1', phase: 'check', criterion: manual });

    expect((await s.download()).ok).toBe(true);

    expect(s.values()).toEqual({
      auditType: 'Control Interno de Gestión',
      auditNumber: '007',
      // Until the checklist is finished (F2-05).
      date: '',
      auditedArea: 'Secretaría Jurídica',
      auditedProcess: 'Contratación',
      processOwner: 'Marta Ruiz',
      criteria: 'Ley 87 de 1993: Artículo 2\nManual interno',
      leadAuditor: s.nameOf(s.lead),
      // The assistant has no box in the form.
      companionAuditors: s.nameOf(s.companion),
      planItems: rows(['P1', 'P2'], 9),
      doItems: rows([], 7),
      checkItems: rows(['V1'], 7),
      actItems: rows([], 7),
    });
  });

  it('has every question when they are more than the rows of the form (CA12)', async () => {
    const s = await setup();
    const questions = Array.from({ length: 11 }, (_, i) => `P${String(i + 1)}`);
    for (const question of questions) await s.plant({ question });

    await s.download({ output: 'pdf' });

    expect(s.values()).toMatchObject({ planItems: rows(questions, 11), doItems: rows([], 7) });
  });

  it('keeps the question of a criterion that left the plan, whose criteria are the new ones', async () => {
    const s = await setup();
    await s.plant({ question: 'P1', criterion: article2 });
    await s.startVersion();
    await s.reapprove([manual]);

    await s.download();

    expect(s.values()).toMatchObject({ criteria: 'Manual interno', planItems: rows(['P1'], 9) });
  });
});

describe('when and who may download it', () => {
  it('is not while it is paused: nothing is filled, pinned or recorded (D10)', async () => {
    const s = await setup();
    s.plantOfficial('02');
    await s.plant();
    await s.startVersion();

    expect(await s.download()).toEqual({ ok: false, error: 'checklist_locked' });
    expect(s.audits.formsFake.store.rendered).toEqual([]);
    expect(s.pinned()).toEqual([]);
    expect(s.entries('audits:checklist:downloaded')).toEqual([]);
  });

  it('is also once the step is completed', async () => {
    const s = await setup();
    const [audit] = s.audits.store.audits;
    if (audit) audit.completedSteps = 2;

    expect((await s.download()).ok).toBe(true);
  });

  it('is whoever sees the audit, also who only reads it', async () => {
    const s = await setup();
    const reader = {
      ...s.assistant,
      capabilities: s.assistant.capabilities.filter((c) => c !== 'audits:checklist:update'),
    };

    for (const actor of [reader, s.head]) {
      expect((await s.download({ actor })).ok).toBe(true);
      expect((await s.form(actor)).ok).toBe(true);
    }
  });

  it('is nobody else', async () => {
    const s = await setup();
    const noReading = { ...s.lead, capabilities: ['audits:access', 'audits:checklist:update'] };
    const colleague = plantAuditor(s.audits, { entityId: s.entityId });

    for (const actor of [colleague, plantHead(s.audits)]) {
      expect(await s.download({ actor })).toEqual({ ok: false, error: 'not_found' });
      expect(await s.form(actor)).toEqual({ ok: false, error: 'not_found' });
    }
    expect(await s.download({ auditId: newId() })).toEqual({ ok: false, error: 'not_found' });
    expect(await s.download({ actor: noReading })).toEqual({ ok: false, error: 'forbidden' });
    expect(await s.form(noReading)).toEqual({ ok: false, error: 'forbidden' });
  });
});

describe('the version of its form and its trace (CA13)', () => {
  it('pins the official one at the first download, apart from the one of the plan', async () => {
    const s = await setup();
    expect(await s.form()).toEqual({
      ok: true,
      value: { source: 'provisional', formVersion: null },
    });
    const versionId = s.plantOfficial('02');

    await s.download({ correlationId: 'corr-0001' });
    s.plantOfficial('03', '2026-12-12');
    await s.download();

    expect(s.pinned()).toMatchObject([{ auditId: s.auditId, versionId }]);
    expect(await s.form()).toEqual({ ok: true, value: { source: 'official', formVersion: '02' } });
    const entries = s.entries('audits:checklist:downloaded');
    expect(entries).toHaveLength(2);
    expect(entries[0]).toEqual({
      id: expect.any(String) as string,
      entityId: s.entityId,
      recordedBy: s.lead.userId,
      origin: 'user',
      action: 'audits:checklist:downloaded',
      subject: { type: 'audit', id: s.auditId },
      details: { formVersionId: versionId },
      correlationId: 'corr-0001',
    });
  });

  it('comes before delivering: without the trace there is no document', async () => {
    const s = await setup();
    s.audits.activityLog = { record: () => Promise.reject(new Error('log down')) };

    await expect(s.download()).rejects.toThrow('log down');
  });

  it.each(['busy', 'failed', 'pdf_unavailable'] as const)(
    'pins and records nothing when the document does not come out: %s',
    async (failure) => {
      const s = await setup();
      s.plantOfficial('02');
      s.audits.formsFake.store.failure = failure;

      expect(await s.download()).toEqual({ ok: false, error: failure });
      expect(s.pinned()).toEqual([]);
      expect(s.entries('audits:checklist:downloaded')).toEqual([]);
    },
  );
});
