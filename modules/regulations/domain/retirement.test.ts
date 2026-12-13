import { describe, expect, it } from 'vitest';
import { checkRetirement, effectiveAt, type Retirement } from './retirement.ts';

const approved = (effectiveFrom: string, versionId: string) => ({ effectiveFrom, versionId });
const retired = (retiredFrom: string): Retirement => ({
  sourceId: 'source-1',
  retiredFrom,
  retiredBy: 'Operador',
  note: 'Derogada',
});

describe('effectiveAt', () => {
  const versions = [approved('2026-01-01', 'v1'), approved('2026-06-01', 'v2')];
  const retirements = [retired('2026-03-01'), retired('2026-09-01')];

  it.each([
    ['2025-12-31', { status: 'none' }],
    ['2026-01-01', { status: 'effective', value: versions[0] }],
    ['2026-02-28', { status: 'effective', value: versions[0] }],
    ['2026-03-01', { status: 'retired', retiredFrom: '2026-03-01' }],
    ['2026-05-31', { status: 'retired', retiredFrom: '2026-03-01' }],
    ['2026-06-01', { status: 'effective', value: versions[1] }],
    ['2026-09-01', { status: 'retired', retiredFrom: '2026-09-01' }],
    ['2027-01-01', { status: 'retired', retiredFrom: '2026-09-01' }],
  ])('on %s the last event decides: %o', (asOf, state) => {
    expect(effectiveAt(versions, retirements, asOf)).toEqual(state);
  });
});

describe('checkRetirement', () => {
  const versions = [approved('2026-01-01', 'v1')];

  it('retires from a date after every event, with who and why trimmed', () => {
    expect(
      checkRetirement(versions, [], { ...retired('2026-02-01'), retiredBy: ' Operador ' }),
    ).toEqual({ ok: true, value: { status: 'new', retirement: retired('2026-02-01') } });
  });

  it('answers repeated for the same retirement, so a command can run again', () => {
    expect(checkRetirement(versions, [retired('2026-02-01')], retired('2026-02-01'))).toEqual({
      ok: true,
      value: { status: 'repeated', retirement: retired('2026-02-01') },
    });
  });

  it.each([
    [[], [], retired('2026-02-01'), 'nothing_to_retire'],
    [versions, [], retired('2026-01-01'), 'retired_from_not_after_current'],
    [versions, [], retired('2026-02-30'), 'invalid_retired_from'],
    [versions, [], { ...retired('2026-02-01'), retiredBy: ' ' }, 'invalid_retired_by'],
    [versions, [], { ...retired('2026-02-01'), note: '' }, 'invalid_note'],
    [versions, [retired('2026-02-01')], retired('2026-03-01'), 'already_retired'],
  ] as const)('rejects %#: %s', (entries, retirements, requested, error) => {
    expect(checkRetirement(entries, retirements, requested)).toEqual({ ok: false, error });
  });
});
