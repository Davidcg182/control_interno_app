import { describe, expect, it } from 'vitest';
import {
  type AnnualPlanAnnulment,
  type AnnualPlanVersion,
  checkAnnualPlanAnnulment,
  checkAnnualPlanYear,
  latestLiveOf,
  nextVersionOf,
} from './annual-audit-plan.ts';

const reason = 'Se subió el archivo equivocado';
const annulmentOf = (versionId: string, overrides: Partial<AnnualPlanAnnulment> = {}) => ({
  id: `annulment-of-${versionId}`,
  versionId,
  reason,
  annulledBy: 'head',
  annulledAt: new Date('2027-01-02T15:00:00Z'),
  ...overrides,
});
const plan = (version: number, annulled = false): AnnualPlanVersion => ({
  id: `v${String(version)}`,
  year: 2027,
  version,
  objectKey: `v${String(version)}.pdf`,
  sha256: 'a'.repeat(64),
  sizeBytes: 10,
  uploadedBy: 'head',
  uploadedAt: new Date('2027-01-02T14:00:00Z'),
  annulment: annulled ? annulmentOf(`v${String(version)}`) : null,
});

describe('the version that governs a year, and the number of the next one', () => {
  it.each([
    ['no versions', [], undefined, 1],
    ['one', [plan(1)], 'v1', 2],
    ['several, in any order', [plan(1), plan(3), plan(2)], 'v3', 4],
    ['the last one annulled', [plan(1), plan(2, true)], 'v1', 3],
    ['one annulled in the middle', [plan(1), plan(2, true), plan(3)], 'v3', 4],
    ['every one annulled', [plan(1, true), plan(2, true)], undefined, 3],
  ])('with %s', (_case, history, effective, next) => {
    expect(latestLiveOf(history)?.id).toBe(effective);
    expect(nextVersionOf(history)).toBe(next);
  });
});

describe('the year of a plan', () => {
  it.each([
    [1999, false],
    [2000, true],
    [2027, true],
    [2028, true],
    [2029, false],
    [2026.5, false],
    [Number.NaN, false],
  ])('%s is valid in 2027: %s', (year, valid) => {
    expect(checkAnnualPlanYear(year, '2027-01-01').ok).toBe(valid);
  });
});

describe('annulling a version', () => {
  const history = [plan(1), plan(2, true), plan(3)];

  it('takes the last live one, with the reason trimmed', () => {
    const requested = annulmentOf('v3', { reason: `  ${reason} ` });

    expect(checkAnnualPlanAnnulment(history, requested)).toEqual({
      ok: true,
      value: { status: 'new', annulment: { ...requested, reason } },
    });
  });

  it('refuses one that a later one replaced, and one that is not in the year', () => {
    for (const id of ['v1', 'v9']) {
      expect(checkAnnualPlanAnnulment(history, annulmentOf(id))).toEqual({
        ok: false,
        error: 'not_latest',
      });
    }
  });

  it('answers the stored annulment when it was already annulled', () => {
    const again = annulmentOf('v2', { id: 'another', annulledBy: 'another head' });

    expect(checkAnnualPlanAnnulment(history, again)).toEqual({
      ok: true,
      value: { status: 'repeated', annulment: annulmentOf('v2') },
    });
  });

  it.each([
    ['nine characters', 'x'.repeat(9), false],
    ['ten', 'x'.repeat(10), true],
    ['five hundred', 'x'.repeat(500), true],
    ['five hundred and one', 'x'.repeat(501), false],
    ['only spaces', ' '.repeat(20), false],
  ])('takes a reason of %s: %#', (_case, text, valid) => {
    const checked = checkAnnualPlanAnnulment(history, annulmentOf('v3', { reason: text }));

    expect(checked.ok ? 'ok' : checked.error).toBe(valid ? 'ok' : 'invalid_reason');
  });
});
