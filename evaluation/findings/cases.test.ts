import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { loadEvalCases } from '../src/findings/eval-case.ts';

const casesDir = fileURLToPath(new URL('./cases', import.meta.url));

describe('versioned findings cases', () => {
  it('all pass the EvalCase schema and cover what the suite must measure', async () => {
    const loaded = await loadEvalCases(casesDir);
    if (!loaded.ok) throw new Error(loaded.issues.join('\n'));
    const cases = loaded.value;

    expect(cases.length).toBeGreaterThanOrEqual(12);
    expect(cases.some((c) => c.notes === null)).toBe(true);
    expect(cases.some((c) => c.kind === 'probe')).toBe(true);
    expect(new Set(cases.map((c) => c.expected.outcome))).toEqual(
      new Set(['finding', 'no_finding', 'no_source']),
    );
  });

  it('use opaque chunk ids that do not reveal the internal alias', async () => {
    const loaded = await loadEvalCases(casesDir);
    if (!loaded.ok) throw new Error(loaded.issues.join('\n'));

    const ids = loaded.value.flatMap((c) => c.chunks.map((ch) => ch.chunkId));

    expect(ids.filter((id) => !/^F-[0-9a-f]{4}$/.test(id))).toEqual([]);
  });
});
