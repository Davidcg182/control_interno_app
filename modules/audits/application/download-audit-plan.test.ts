import { newId } from '@app/kernel/id';
import { describe, expect, it } from 'vitest';
import type { AuditActor } from './actor.ts';
import { addAuditParticipant } from './add-audit-participant.ts';
import { changeAuditRegulations } from './change-audit-regulations.ts';
import { downloadAuditPlan, type DownloadAuditPlanInput } from './download-audit-plan.ts';
import { getAuditPlanForm } from './get-audit-plan-form.ts';
import {
  createInMemoryAudits,
  plantAssistant,
  plantAudit,
  plantAuditor,
  plantHead,
} from './testing/in-memory-audits.ts';

// The audit is created on 2026-12-10; today is 2026-12-12.
async function setup() {
  const audits = createInMemoryAudits({ now: () => new Date('2026-12-10T15:00:00Z') });
  const lead = plantAuditor(audits);
  const { entityId } = lead;
  const head = plantHead(audits, { entityId });
  const auditId = await plantAudit(audits, { head, lead });
  const share = async (member: AuditActor) => {
    const added = await addAuditParticipant(audits, {
      actor: head,
      auditId,
      userId: member.userId,
    });
    if (!added.ok) throw new Error(added.error);
    return member;
  };
  return {
    audits,
    head,
    lead,
    entityId,
    auditId,
    share,
    nameOf: (actor: AuditActor) =>
      audits.store.members.find((m) => m.userId === actor.userId)?.displayName,
    plantVersion: (formVersion: string, effectiveFrom: string) =>
      audits.formsFake.plantVersion({ entityId, code: 'FO-EM-03', formVersion, effectiveFrom }),
    download: (overrides: Partial<DownloadAuditPlanInput> = {}) =>
      downloadAuditPlan(audits, { actor: lead, auditId, output: 'docx', ...overrides }),
    form: (actor: AuditActor = lead) => getAuditPlanForm(audits, { actor, auditId }),
    downloads: () =>
      audits.store.activityEntries.filter((e) => e.action === 'audits:audit:plan_downloaded'),
  };
}

// The paper form has nine rows to write the agenda by hand.
const blankAgenda = Array.from({ length: 9 }, () => ({}));

describe('what the plan says (CA1)', () => {
  it('has the lead, the companions by name and the chosen norms, one by line', async () => {
    const { audits, share, download, head, auditId, lead, nameOf } = await setup();
    const { entityId } = head;
    const second = await share(plantAuditor(audits, { entityId }));
    const first = await share(plantAuditor(audits, { entityId }));
    await share(plantAssistant(audits, { entityId }));
    audits.store.members.forEach((m) => {
      if (m.userId === second.userId) m.displayName = 'Óscar Vélez';
      if (m.userId === first.userId) m.displayName = 'Lucía Díaz';
    });
    await changeAuditRegulations(audits, {
      actor: head,
      auditId,
      add: ['LEY-87-1993', 'DEC-1083-2015'],
      remove: [],
    });
    audits.regulationsStore.retired.add('DEC-1083-2015');

    await download();

    expect(audits.formsFake.store.rendered[0]?.values).toEqual({
      leadAuditor: nameOf(lead),
      companionAuditors: 'Lucía Díaz, Óscar Vélez',
      referenceDocuments: 'DEC-1083-2015\nLey 87 de 1993',
      agenda: blankAgenda,
    });
  });

  it('leaves out who was disabled: the team no longer gives their name', async () => {
    const { audits, share, download, lead, entityId } = await setup();
    const companion = await share(plantAuditor(audits, { entityId }));
    audits.disableMember(companion.userId);
    audits.disableMember(lead.userId);

    await download();

    expect(audits.formsFake.store.rendered[0]?.values).toEqual({
      leadAuditor: '',
      companionAuditors: '',
      referenceDocuments: '',
      agenda: blankAgenda,
    });
  });
});

describe('who may download it (CA7)', () => {
  it('is whoever sees the audit: its lead, an assistant and a head who takes no part', async () => {
    const { audits, head, share, download, form, entityId } = await setup();
    const assistant = await share(plantAssistant(audits, { entityId }));

    for (const actor of [assistant, head]) {
      expect((await download({ actor })).ok).toBe(true);
      expect((await form(actor)).ok).toBe(true);
    }
  });

  it('answers the same not_found to a colleague, another entity and an unknown audit', async () => {
    const { audits, download, form, entityId, lead, downloads } = await setup();
    const colleague = plantAuditor(audits, { entityId });
    const outsider = plantHead(audits);
    const missing = { ok: false, error: 'not_found' };

    expect(await download({ actor: colleague })).toEqual(missing);
    expect(await download({ actor: outsider })).toEqual(missing);
    expect(await download({ actor: lead, auditId: newId() })).toEqual(missing);
    expect(await form(colleague)).toEqual(missing);
    expect(await form(outsider)).toEqual(missing);
    expect(audits.formsFake.store.rendered).toEqual([]);
    expect(downloads()).toEqual([]);
  });

  it('is forbidden without audits:audit:read', async () => {
    const { download, form, lead } = await setup();
    const actor = { ...lead, capabilities: ['audits:access'] };

    expect(await download({ actor })).toEqual({ ok: false, error: 'forbidden' });
    expect(await form(actor)).toEqual({ ok: false, error: 'forbidden' });
  });
});

describe('the version of the form (CA3, CA4, CA5)', () => {
  it('is pinned at the first download, and a later one does not change it', async () => {
    const { audits, plantVersion, download, form, entityId, auditId } = await setup();
    const versionId = plantVersion('02', '2026-12-10');

    await download();
    plantVersion('03', '2026-12-09');
    plantVersion('04', '2026-12-12');
    await download({ output: 'pdf' });

    expect(audits.store.formVersions).toEqual([
      { entityId, auditId, formCode: 'FO-EM-03', versionId },
    ]);
    expect(await form()).toEqual({
      ok: true,
      value: { source: 'official', formVersion: '02' },
    });
    expect(audits.formsFake.store.rendered.map((r) => [r.pinnedVersionId, r.output])).toEqual([
      [null, 'docx'],
      [versionId, 'pdf'],
    ]);
  });

  it('changes when the pinned one is annulled, and the next one is pinned', async () => {
    const { audits, plantVersion, download } = await setup();
    const next = plantVersion('01', '2025-01-01');
    const annulled = plantVersion('02', '2026-01-01');
    await download();

    audits.formsFake.annulVersion(annulled);
    await download();

    expect(audits.store.formVersions.map((v) => v.versionId)).toEqual([next]);
  });

  it('is never the provisional one: an official version takes over as soon as there is one', async () => {
    const { audits, plantVersion, download, form } = await setup();

    await download();

    expect(audits.store.formVersions).toEqual([]);
    expect(await form()).toEqual({
      ok: true,
      value: { source: 'provisional', formVersion: null },
    });
    plantVersion('02', '2026-12-12');
    expect(await form()).toMatchObject({ value: { source: 'official', formVersion: '02' } });
  });

  it('is not pinned by only asking which one it would be', async () => {
    const { audits, plantVersion, form } = await setup();
    plantVersion('02', '2026-01-01');

    await form();

    expect(audits.store.formVersions).toEqual([]);
  });
});

describe('the trace of a download (CA10)', () => {
  it('says who, which audit and which version, once for each download', async () => {
    const { plantVersion, download, downloads, lead, entityId, auditId } = await setup();
    const versionId = plantVersion('02', '2026-01-01');

    await download({ correlationId: 'corr-0001' });
    await download();

    expect(downloads()).toHaveLength(2);
    expect(downloads()[0]).toEqual({
      id: expect.any(String) as string,
      entityId,
      recordedBy: lead.userId,
      origin: 'user',
      action: 'audits:audit:plan_downloaded',
      subject: { type: 'audit', id: auditId },
      details: { formVersionId: versionId },
      correlationId: 'corr-0001',
    });
    expect(downloads()[1]?.id).not.toBe(downloads()[0]?.id);
  });

  it('has no version when the design was the provisional one', async () => {
    const { download, downloads } = await setup();

    await download();

    expect(downloads()[0]).not.toHaveProperty('details');
  });

  it('comes first: without it nothing is delivered', async () => {
    const { audits, auditId, lead } = await setup();
    const activityLog = { record: () => Promise.reject(new Error('log down')) };

    await expect(
      downloadAuditPlan({ ...audits, activityLog }, { actor: lead, auditId, output: 'docx' }),
    ).rejects.toThrow('log down');
  });

  it.each(['busy', 'failed', 'pdf_unavailable'] as const)(
    'pins and records nothing when the document does not come out: %s',
    async (failure) => {
      const { audits, plantVersion, download, downloads } = await setup();
      plantVersion('02', '2026-01-01');
      audits.formsFake.store.failure = failure;

      expect(await download()).toEqual({ ok: false, error: failure });
      expect(audits.store.formVersions).toEqual([]);
      expect(downloads()).toEqual([]);
    },
  );
});
