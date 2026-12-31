import { newId } from '@app/kernel/id';
import { describe, expect, it, vi } from 'vitest';
import { addAuditParticipant } from './add-audit-participant.ts';
import { getAudit } from './get-audit.ts';
import { listAuditParticipants } from './list-audit-participants.ts';
import { listAudits } from './list-audits.ts';
import { removeAuditParticipant } from './remove-audit-participant.ts';
import { changeAuditRegulations } from './change-audit-regulations.ts';
import {
  createInMemoryAudits,
  plantAssistant,
  plantAudit,
  plantAuditor,
  plantHead,
} from './testing/in-memory-audits.ts';

async function setup() {
  const audits = createInMemoryAudits();
  const lead = plantAuditor(audits);
  const { entityId } = lead;
  const ana = plantAuditor(audits, { entityId });
  const aux = plantAssistant(audits, { entityId });
  const head = plantHead(audits, { entityId });
  const stranger = plantAuditor(audits);
  const auditId = await plantAudit(audits, { head, lead });
  audits.store.activityEntries.length = 0;

  const add = (userId: string, actor = lead) =>
    addAuditParticipant(audits, { actor, auditId, userId });
  const remove = (userId: string, actor = lead) =>
    removeAuditParticipant(audits, { actor, auditId, userId });
  const view = (actor: typeof lead) => getAudit(audits, { actor, auditId });
  const edit = (actor: typeof lead) =>
    changeAuditRegulations(audits, { actor, auditId, add: ['LEY-87-1993'], remove: [] });
  const actions = () => audits.store.activityEntries.map((entry) => entry.action);
  return { audits, lead, ana, aux, head, stranger, auditId, add, remove, view, edit, actions };
}

describe('sharing an audit', () => {
  it('lets the lead add an auditor, who reads and edits', async () => {
    const { lead, ana, auditId, add, view, edit, actions, audits } = await setup();

    expect(await add(ana.userId)).toEqual({ ok: true, value: undefined });

    const seen = await view(ana);
    expect(seen.ok && [seen.value.role, seen.value.canManageParticipants]).toEqual([
      'auditor',
      false,
    ]);
    expect((await edit(ana)).ok).toBe(true);
    expect(actions()).toContain('audits:participant:added');
    expect(audits.store.activityEntries[0]).toMatchObject({
      recordedBy: lead.userId,
      subject: { type: 'audit', id: auditId },
    });
  });

  it('lets an added assistant only read', async () => {
    const { aux, add, view, edit } = await setup();
    await add(aux.userId);

    const seen = await view(aux);

    expect(seen.ok && seen.value.role).toBe('assistant');
    expect(await edit(aux)).toEqual({ ok: false, error: 'forbidden' });
  });

  it('keeps an assistant read-only even if their role later allows editing', async () => {
    const { aux, add, edit } = await setup();
    await add(aux.userId);
    const promoted = { ...aux, capabilities: [...aux.capabilities, 'audits:audit:update'] };

    expect(await edit(promoted)).toEqual({ ok: false, error: 'forbidden' });
  });

  it('adds nobody twice and records only the first time', async () => {
    const { lead, ana, add, actions, audits } = await setup();
    await add(ana.userId);

    expect((await add(ana.userId)).ok).toBe(true);
    expect((await add(lead.userId)).ok).toBe(true);

    expect(audits.store.participants).toHaveLength(2);
    expect(actions()).toEqual(['audits:participant:added']);
  });

  it('removes a participant, who no longer finds the audit', async () => {
    const { ana, add, remove, view, actions } = await setup();
    await add(ana.userId);

    expect((await remove(ana.userId)).ok).toBe(true);
    expect((await remove(ana.userId)).ok).toBe(true);

    expect(await view(ana)).toEqual({ ok: false, error: 'not_found' });
    expect(actions()).toEqual(['audits:participant:added', 'audits:participant:removed']);
  });

  it('never removes the lead, whoever asks', async () => {
    const { lead, head, remove } = await setup();

    for (const actor of [lead, head]) {
      expect(await remove(lead.userId, actor)).toEqual({
        ok: false,
        error: 'lead_cannot_be_removed',
      });
    }
  });

  it('records no removal when the participant became the lead in the meantime', async () => {
    const { audits, ana, add, remove, actions } = await setup();
    await add(ana.userId);
    vi.spyOn(audits.audits, 'removeParticipant').mockResolvedValueOnce(false);

    expect(await remove(ana.userId)).toEqual({ ok: true, value: undefined });
    expect(actions()).toEqual(['audits:participant:added']);
  });

  it('lets only the lead or the head share', async () => {
    const { ana, aux, add, remove } = await setup();
    await add(ana.userId);

    expect(await add(aux.userId, ana)).toEqual({ ok: false, error: 'forbidden' });
    expect(await remove(ana.userId, ana)).toEqual({ ok: false, error: 'forbidden' });
  });

  it('answers not_found to who cannot see the audit and to people outside the entity', async () => {
    const { ana, stranger, add, remove } = await setup();

    for (const attempt of [
      add(ana.userId, ana),
      add(stranger.userId, stranger),
      add(stranger.userId),
      add(newId()),
      remove(stranger.userId),
    ]) {
      expect(await attempt).toEqual({ ok: false, error: 'not_found' });
    }
  });

  it('does not add a disabled user, but can still remove them', async () => {
    const { ana, aux, add, remove, audits } = await setup();
    await add(ana.userId);
    audits.disableMember(ana.userId);
    audits.disableMember(aux.userId);

    expect(await add(aux.userId)).toEqual({ ok: false, error: 'not_found' });
    expect((await remove(ana.userId)).ok).toBe(true);
  });
});

describe('the head of control', () => {
  it('reads and edits every audit of the entity without taking part', async () => {
    const { audits, head, auditId, view, edit } = await setup();

    const seen = await view(head);
    const listed = await listAudits(audits, { actor: head });

    expect(seen.ok && [seen.value.role, seen.value.canManageParticipants]).toEqual([null, true]);
    expect(listed.ok && listed.value.map((a) => [a.id, a.role])).toEqual([[auditId, null]]);
    expect((await edit(head)).ok).toBe(true);
  });

  it('changes the participants of any audit', async () => {
    const { head, ana, add } = await setup();

    expect((await add(ana.userId, head)).ok).toBe(true);
  });

  it('sees nothing of another entity', async () => {
    const { audits, view } = await setup();
    const otherHead = plantHead(audits);

    expect(await view(otherHead)).toEqual({ ok: false, error: 'not_found' });
    expect(await listAudits(audits, { actor: otherHead })).toEqual({ ok: true, value: [] });
  });
});

describe('listAuditParticipants', () => {
  it('shows the participants by name, the lead first, and who can be added', async () => {
    const { audits, lead, ana, aux, head, auditId, add } = await setup();
    await add(ana.userId);

    const result = await listAuditParticipants(audits, { actor: lead, auditId });

    if (!result.ok) throw new Error(result.error);
    expect(result.value.canManage).toBe(true);
    expect(result.value.participants.map((p) => [p.userId, p.role])).toEqual([
      [lead.userId, 'lead_auditor'],
      [ana.userId, 'auditor'],
    ]);
    expect(result.value.participants.every((p) => p.displayName !== null)).toBe(true);
    expect(result.value.candidates.map((c) => [c.userId, c.canEdit]).sort()).toEqual(
      [
        [aux.userId, false],
        [head.userId, true],
      ].sort(),
    );
  });

  it('offers no candidates to who cannot share, and no name for a disabled participant', async () => {
    const { audits, lead, ana, auditId, add } = await setup();
    await add(ana.userId);
    audits.disableMember(lead.userId);

    const result = await listAuditParticipants(audits, { actor: ana, auditId });

    if (!result.ok) throw new Error(result.error);
    expect([result.value.canManage, result.value.candidates]).toEqual([false, []]);
    expect(result.value.participants[0]).toEqual({
      userId: lead.userId,
      displayName: null,
      role: 'lead_auditor',
    });
  });

  it('answers not_found across entities and forbids without audits:audit:read', async () => {
    const { audits, lead, stranger, auditId } = await setup();

    expect(await listAuditParticipants(audits, { actor: stranger, auditId })).toEqual({
      ok: false,
      error: 'not_found',
    });
    expect(
      await listAuditParticipants(audits, { actor: { ...lead, capabilities: [] }, auditId }),
    ).toEqual({ ok: false, error: 'forbidden' });
  });
});
