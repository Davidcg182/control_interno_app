import { describe, expect, it } from 'vitest';
import {
  type AgendaRow,
  type AuditPlanContent,
  changeAuditPlan,
  completeAuditPlan,
  criteriaUsing,
  emptyAgendaRow,
  emptyAuditPlan,
  type PlanInForce,
} from './audit-plan.ts';

const law87 = 'LEY-87-1993';
const decree1083 = 'DEC-1083-2015';
const plan = (content: Partial<AuditPlanContent> = {}): AuditPlanContent => ({
  ...emptyAuditPlan,
  ...content,
});
const row = (cells: Partial<AgendaRow>): AgendaRow => ({ ...emptyAgendaRow, ...cells });

const change = (
  content: Partial<AuditPlanContent>,
  {
    current = null,
    revision = current?.revision ?? 0,
    chosenCodes = [law87],
    completedSteps = 0,
  }: {
    current?: PlanInForce | null;
    revision?: number;
    chosenCodes?: string[];
    completedSteps?: number;
  } = {},
) =>
  changeAuditPlan(current, { revision, content: plan(content) }, { chosenCodes, completedSteps });

const fieldsRefused = (content: Partial<AuditPlanContent>) => {
  const changed = change(content);
  if (changed.ok) return [];
  return changed.error === 'dates_out_of_order' ? changed.fields : changed.error;
};

describe('the dates and times of a plan (CA8)', () => {
  it.each<[string, Partial<AuditPlanContent>, string[]]>([
    ['ends the day it starts', { startDate: '2026-12-10', endDate: '2026-12-10' }, []],
    ['ends before', { startDate: '2026-12-10', endDate: '2026-12-09' }, ['endDate']],
    ['has no start', { endDate: '2026-12-09' }, []],
    ['has no end', { startDate: '2026-12-10' }, []],
    ['closes the day it opens', { openingDate: '2026-12-10', closingDate: '2026-12-10' }, []],
    [
      'closes a day before',
      {
        openingDate: '2026-12-10',
        openingTime: '08:00',
        closingDate: '2026-12-09',
        closingTime: '17:00',
      },
      ['closingDate'],
    ],
    [
      'closes the same day, earlier',
      {
        openingDate: '2026-12-10',
        openingTime: '08:00',
        closingDate: '2026-12-10',
        closingTime: '07:59',
      },
      ['closingTime'],
    ],
    [
      'closes the same day at the same time',
      {
        openingDate: '2026-12-10',
        openingTime: '08:00',
        closingDate: '2026-12-10',
        closingTime: '08:00',
      },
      [],
    ],
    [
      'closes another day, earlier in the day',
      {
        openingDate: '2026-12-10',
        openingTime: '08:00',
        closingDate: '2026-12-11',
        closingTime: '07:00',
      },
      [],
    ],
    ['has only the times', { openingTime: '08:00', closingTime: '07:00' }, []],
  ])('%s', (_case, content, fields) => {
    expect(fieldsRefused(content)).toEqual(fields);
  });

  it('refuses an activity that does not end after it starts, by its place in what was sent', () => {
    expect(
      fieldsRefused({
        agenda: [
          emptyAgendaRow,
          row({ startTime: '08:00', endTime: '08:00' }),
          row({ startTime: '08:00', endTime: '08:01' }),
          row({ startTime: '08:00' }),
          row({ endTime: '08:00' }),
          row({ startTime: '10:00', endTime: '09:00' }),
        ],
      }),
    ).toEqual(['agenda.1.endTime', 'agenda.5.endTime']);
  });

  it('says every field that is out of order at once', () => {
    expect(
      fieldsRefused({
        startDate: '2026-12-10',
        endDate: '2026-12-01',
        openingDate: '2026-12-10',
        closingDate: '2026-12-09',
      }),
    ).toEqual(['endDate', 'closingDate']);
  });
});

describe('what is kept of a plan', () => {
  it('trims every text and drops the criteria and rows with nothing in them', () => {
    const changed = change({
      objective: '  Verificar \n el proceso ',
      criteria: [
        { regulationCode: null, text: '  ' },
        { regulationCode: law87, text: '' },
        { regulationCode: null, text: ' Manual interno ' },
      ],
      agenda: [row({ place: '  ' }), row({ activity: ' Apertura ' })],
    });

    expect(changed).toEqual({
      ok: true,
      value: {
        changed: true,
        revision: 1,
        content: plan({
          objective: 'Verificar \n el proceso',
          criteria: [
            { regulationCode: law87, text: '' },
            { regulationCode: null, text: 'Manual interno' },
          ],
          agenda: [row({ activity: 'Apertura' })],
        }),
      },
    });
  });

  it('reads as empty what an older plan did not have', () => {
    expect(completeAuditPlan({ scope: 'Vigencia 2026' })).toEqual(plan({ scope: 'Vigencia 2026' }));
  });
});

describe('what a change is refused for', () => {
  const current: PlanInForce = {
    revision: 3,
    content: plan({
      scope: 'Vigencia 2026',
      criteria: [{ regulationCode: law87, text: 'Art. 2' }],
    }),
  };
  const late = { startDate: '2026-12-10', endDate: '2026-12-09' };
  const unchosen = { criteria: [{ regulationCode: decree1083, text: '' }] };

  it('is, in order: approved, changed by somebody else, norm not chosen, dates', () => {
    const wrong = { ...late, ...unchosen };

    expect(change(wrong, { current, revision: 2, completedSteps: 1 })).toEqual({
      ok: false,
      error: 'plan_approved',
    });
    expect(change(wrong, { current, revision: 2 })).toEqual({ ok: false, error: 'plan_changed' });
    expect(change(wrong, { current })).toEqual({
      ok: false,
      error: 'criterion_regulation_not_chosen',
    });
    expect(change(late, { current })).toEqual({
      ok: false,
      error: 'dates_out_of_order',
      fields: ['endDate'],
    });
  });

  it('is nothing when it says what is already kept, even from an older reading', () => {
    const { content } = current;
    // jsonb gives the keys back in another order.
    const reordered = completeAuditPlan(Object.fromEntries(Object.entries(content).reverse()));

    for (const revision of [1, 3]) {
      expect(
        change({ ...reordered, scope: ' Vigencia 2026 ' }, { current, revision, chosenCodes: [] }),
      ).toEqual({ ok: true, value: { changed: false, revision: 3, content } });
    }
    expect(change(content, { current, completedSteps: 1 })).toEqual({
      ok: false,
      error: 'plan_approved',
    });
  });

  it('tells apart plans that differ in one criterion or one cell', () => {
    const criterion = { regulationCode: null, text: 'Art. 2' };

    expect(change({ ...current.content, criteria: [criterion] }, { current })).toMatchObject({
      value: { changed: true, revision: 4 },
    });
    expect(
      change({ ...current.content, agenda: [row({ place: 'Sala 1' })] }, { current }),
    ).toMatchObject({ value: { changed: true, revision: 4 } });
  });

  it('is a revision that does not exist yet, too', () => {
    expect(change({ scope: 'x' }, { revision: 1 })).toEqual({ ok: false, error: 'plan_changed' });
    expect(change({})).toEqual({
      ok: true,
      value: { changed: false, revision: 0, content: emptyAuditPlan },
    });
  });
});

describe('criteriaUsing', () => {
  it('gives the places of the criteria of a norm, from 1', () => {
    const content = plan({
      criteria: [
        { regulationCode: law87, text: 'a' },
        { regulationCode: null, text: 'b' },
        { regulationCode: law87, text: 'c' },
      ],
    });

    expect(criteriaUsing(content, law87)).toEqual([1, 3]);
    expect(criteriaUsing(content, decree1083)).toEqual([]);
  });
});
