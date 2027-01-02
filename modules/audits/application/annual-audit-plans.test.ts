import { newId } from '@app/kernel/id';
import { describe, expect, it } from 'vitest';
import type { AuditActor } from './actor.ts';
import { annulAnnualAuditPlan } from './annul-annual-audit-plan.ts';
import { downloadAnnualAuditPlan } from './download-annual-audit-plan.ts';
import { listAnnualAuditPlans } from './list-annual-audit-plans.ts';
import { registerAnnualAuditPlan } from './register-annual-audit-plan.ts';
import { createInMemoryAnnualAuditPlans } from './testing/in-memory-annual-audit-plans.ts';
import {
  createInMemoryAudits,
  plantAssistant,
  plantAuditor,
  plantHead,
} from './testing/in-memory-audits.ts';

const reason = 'Se subió el archivo equivocado';
const pdf = (text: string) => new TextEncoder().encode(`%PDF-1.7 ${text}`);

// Two heads of the same entity, on 2026-12-12 in Colombia.
function setup() {
  const audits = createInMemoryAudits();
  const annual = createInMemoryAnnualAuditPlans(() => new Date('2026-12-12T15:00:00Z'));
  const deps = { ...audits, ...annual };
  const head = plantHead(audits);
  const { entityId } = head;
  const failOnce = { log: false };
  const withLog = {
    ...deps,
    activityLog: {
      record: (entry: Parameters<typeof audits.activityLog.record>[0]) => {
        if (!failOnce.log) return audits.activityLog.record(entry);
        failOnce.log = false;
        return Promise.reject(new Error('log down'));
      },
    },
  };
  const register = async (
    overrides: {
      actor?: AuditActor;
      year?: number;
      versionId?: string;
      bytes?: Uint8Array;
    } = {},
  ) => {
    const input = { actor: head, year: 2026, versionId: newId(), bytes: pdf('plan'), ...overrides };
    const result = await registerAnnualAuditPlan(withLog, { ...input, correlationId: 'corr-0001' });
    return { versionId: input.versionId, result: result.ok ? 'ok' : result.error };
  };
  const read = async (actor: AuditActor = head) => {
    const listed = await listAnnualAuditPlans(deps, { actor });
    if (!listed.ok) throw new Error(listed.error);
    return listed.value.years;
  };
  return {
    audits,
    annual,
    deps,
    withLog,
    head,
    colleague: plantHead(audits, { entityId }),
    auditor: plantAuditor(audits, { entityId }),
    assistant: plantAssistant(audits, { entityId }),
    outsider: plantHead(audits),
    logFailsOnce: () => (failOnce.log = true),
    register,
    read,
    annul: async (versionId: string, overrides: { actor?: AuditActor; reason?: string } = {}) => {
      const input = { actor: head, versionId, reason, ...overrides };
      const result = await annulAnnualAuditPlan(withLog, { ...input, correlationId: 'corr-0002' });
      return result.ok ? 'ok' : result.error;
    },
    download: (versionId: string, actor: AuditActor = head) =>
      downloadAnnualAuditPlan(deps, { actor, versionId }),
    statuses: async () =>
      (await read()).map(({ year, versions }) => [
        year,
        versions.map((v) => `${String(v.version)} ${v.status}`),
      ]),
    entries: () => audits.store.activityEntries,
  };
}

describe('uploading the annual plan', () => {
  it('makes it the one of its year, with who uploaded it and when (CA1, CA10)', async () => {
    const s = setup();

    const { versionId, result } = await s.register();

    expect(result).toBe('ok');
    expect(await s.read()).toEqual([
      {
        year: 2026,
        versions: [
          {
            id: versionId,
            version: 1,
            status: 'effective',
            annullable: true,
            displayName: 'Jefe 1',
            at: new Date('2026-12-12T15:00:00Z'),
            annulment: null,
          },
        ],
      },
    ]);
    expect([...s.annual.kept.objects.values()]).toEqual([pdf('plan')]);
    expect(s.entries()).toEqual([
      {
        id: versionId,
        entityId: s.head.entityId,
        recordedBy: s.head.userId,
        origin: 'user',
        action: 'audits:annual_plan:registered',
        subject: { type: 'annual_audit_plan_version', id: versionId },
        correlationId: 'corr-0001',
      },
    ]);
  });

  it('replaces the one of the same year, and leaves the other years alone (CA2)', async () => {
    const s = setup();
    await s.register({ year: 2025 });
    await s.register();
    await s.register({ actor: s.colleague, bytes: pdf('corrected') });

    expect(await s.statuses()).toEqual([
      [2026, ['2 effective', '1 superseded']],
      [2025, ['1 effective']],
    ]);
    const [year] = await s.read();
    expect(year?.versions.map((v) => v.annullable)).toEqual([true, false]);
    expect(year?.versions.map((v) => v.displayName)).toEqual(['Jefe 2', 'Jefe 1']);
  });

  it('completes the log, once, when the same request comes again (CA8)', async () => {
    const s = setup();
    const versionId = newId();
    s.logFailsOnce();
    await expect(s.register({ versionId })).rejects.toThrow('log down');

    expect((await s.register({ versionId })).result).toBe('ok');
    expect((await s.register({ versionId, actor: s.colleague })).result).toBe('ok');

    expect(await s.statuses()).toEqual([[2026, ['1 effective']]]);
    expect(s.entries()).toMatchObject([{ id: versionId, recordedBy: s.head.userId }]);
  });

  it('leaves no version when the file could not be kept', async () => {
    const s = setup();
    s.annual.kept.failure = new Error('storage down');

    await expect(s.register()).rejects.toThrow('storage down');

    expect(await s.read()).toEqual([]);
    expect(s.entries()).toEqual([]);
  });

  it('takes a PDF of up to 20 MB, of a year from 2000 to the next one (CA5)', async () => {
    const s = setup();
    const ofSize = (size: number) => {
      const bytes = new Uint8Array(size);
      bytes.set(pdf(''));
      return bytes;
    };
    const limit = 20 * 1024 * 1024;

    for (const year of [1999, 2028]) {
      expect((await s.register({ year })).result).toBe('invalid_year');
    }
    expect((await s.register({ bytes: Uint8Array.of(0x50, 0x4b, 3, 4) })).result).toBe('not_a_pdf');
    expect((await s.register({ bytes: ofSize(limit + 1) })).result).toBe('too_large');
    expect([await s.read(), s.annual.kept.objects.size, s.entries()]).toEqual([[], 0, []]);

    for (const year of [2000, 2027]) expect((await s.register({ year })).result).toBe('ok');
    expect((await s.register({ bytes: ofSize(limit) })).result).toBe('ok');
  });

  it('has no name for who is no longer active', async () => {
    const s = setup();
    await s.register();
    s.audits.disableMember(s.head.userId);

    expect((await s.read(s.colleague))[0]?.versions[0]?.displayName).toBeNull();
  });
});

describe('annulling the annual plan (CA3)', () => {
  it('makes the earlier one govern again, and then none', async () => {
    const s = setup();
    const { versionId: first } = await s.register();
    const { versionId: second } = await s.register({ bytes: pdf('wrong') });
    await s.register({ year: 2025 });

    expect(await s.annul(second, { actor: s.colleague, reason: `  ${reason} ` })).toBe('ok');

    expect(await s.statuses()).toEqual([
      [2026, ['2 annulled', '1 effective']],
      [2025, ['1 effective']],
    ]);
    expect((await s.read())[0]?.versions).toMatchObject([
      { annullable: false, annulment: { reason, displayName: 'Jefe 2' } },
      { annullable: true, annulment: null },
    ]);

    expect(await s.annul(first)).toBe('ok');
    expect((await s.statuses())[0]).toEqual([2026, ['2 annulled', '1 annulled']]);
    await s.register();
    expect((await s.statuses())[0]).toEqual([2026, ['3 effective', '2 annulled', '1 annulled']]);
  });

  it('is refused for an earlier one, and without a reason of 10 to 500 characters', async () => {
    const s = setup();
    const { versionId: first } = await s.register();
    const { versionId: second } = await s.register({ bytes: pdf('other') });

    expect(await s.annul(first)).toBe('not_latest');
    for (const short of ['corto', ' '.repeat(20), 'x'.repeat(501)]) {
      expect(await s.annul(second, { reason: short })).toBe('invalid_reason');
    }
    expect(await s.statuses()).toEqual([[2026, ['2 effective', '1 superseded']]]);
  });

  it('leaves one entry without the reason, also when it is repeated (CA10)', async () => {
    const s = setup();
    const { versionId } = await s.register();
    s.logFailsOnce();
    await expect(s.annul(versionId)).rejects.toThrow('log down');

    expect(await s.annul(versionId, { actor: s.colleague })).toBe('ok');
    expect(s.entries()).toHaveLength(1);
    expect(await s.annul(versionId)).toBe('ok');
    expect(await s.annul(versionId, { reason: 'Otro motivo distinto' })).toBe('ok');

    const annulment = s.annual.store.versions[0]?.plan.annulment;
    expect(annulment).toMatchObject({ reason, annulledBy: s.head.userId });
    expect(s.entries().slice(1)).toEqual([
      {
        id: annulment?.id,
        entityId: s.head.entityId,
        recordedBy: s.head.userId,
        origin: 'user',
        action: 'audits:annual_plan:annulled',
        subject: { type: 'annual_audit_plan_version', id: versionId },
        correlationId: 'corr-0002',
      },
    ]);
  });

  it('answers what the other head decided when both annul at once (CA9)', async () => {
    const s = setup();
    const { versionId } = await s.register();

    expect(
      await Promise.all([s.annul(versionId), s.annul(versionId, { actor: s.colleague })]),
    ).toEqual(['ok', 'ok']);

    expect(s.entries().filter((e) => e.action === 'audits:annual_plan:annulled')).toHaveLength(1);
  });

  it('records nothing when the store refused it and it is the last one again', async () => {
    const s = setup();
    const { versionId } = await s.register();
    s.withLog.annualPlans = {
      ...s.annual.annualPlans,
      saveAnnulment: () => Promise.resolve(false),
    };

    expect(await s.annul(versionId)).toBe('not_latest');

    expect(await s.statuses()).toEqual([[2026, ['1 effective']]]);
    expect(s.entries()).toHaveLength(1);
  });
});

describe('downloading the annual plan (CA4)', () => {
  it('gives the bytes that were uploaded, whatever became of that version', async () => {
    const s = setup();
    const { versionId: replaced } = await s.register({ bytes: pdf('one') });
    const { versionId: annulled } = await s.register({ bytes: pdf('two') });
    await s.annul(annulled);
    await s.register({ bytes: pdf('three') });

    expect(await s.download(replaced)).toEqual({
      ok: true,
      value: { bytes: pdf('one'), year: 2026, version: 1 },
    });
    expect(await s.download(annulled, s.colleague)).toEqual({
      ok: true,
      value: { bytes: pdf('two'), year: 2026, version: 2 },
    });
  });
});

describe('who reaches the annual plan', () => {
  it('is only the head of control (CA6)', async () => {
    const s = setup();
    const { versionId } = await s.register();

    for (const actor of [s.auditor, s.assistant]) {
      expect((await s.register({ actor })).result).toBe('forbidden');
      expect(await s.annul(versionId, { actor })).toBe('forbidden');
      for (const refused of [
        await listAnnualAuditPlans(s.deps, { actor }),
        await s.download(versionId, actor),
      ]) {
        expect(refused).toEqual({ ok: false, error: 'forbidden' });
      }
    }
    expect(await s.statuses()).toEqual([[2026, ['1 effective']]]);
  });

  it('never sees the one of another entity (CA7)', async () => {
    const s = setup();
    const { versionId } = await s.register();

    expect(await s.read(s.outsider)).toEqual([]);
    for (const id of [versionId, newId()]) {
      expect(await s.annul(id, { actor: s.outsider })).toBe('not_found');
      expect(await s.download(id, s.outsider)).toEqual({ ok: false, error: 'not_found' });
    }
    expect((await s.register({ actor: s.outsider })).result).toBe('ok');
    expect(await s.statuses()).toEqual([[2026, ['1 effective']]]);
  });
});
