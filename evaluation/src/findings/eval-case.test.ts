import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { type EvalCase, loadEvalCases, parseEvalCase, toDraftRequest } from './eval-case.ts';
import { sampleCase } from './sample-case.ts';

const issuesOf = (input: unknown) => {
  const parsed = parseEvalCase(input);
  return parsed.ok ? [] : parsed.issues;
};

async function casesDir(files: Record<string, unknown>) {
  const dir = await mkdtemp(join(tmpdir(), 'eval-cases-'));
  for (const [name, content] of Object.entries(files)) {
    await writeFile(join(dir, name), JSON.stringify(content));
  }
  return dir;
}

describe('eval case', () => {
  it('accepts a well-formed case', () => {
    expect(parseEvalCase(sampleCase())).toMatchObject({ ok: true, value: { id: 'c9-sample' } });
  });

  it('rejects duplicate chunk ids', () => {
    const c = sampleCase();
    const [, distractor] = c.chunks;
    if (!distractor) throw new Error('sample case changed');
    c.chunks.push({ ...distractor, chunkId: 'F-0a01' });

    expect(issuesOf(c)).toEqual([expect.stringContaining('duplicate chunk id F-0a01')]);
  });

  it('rejects an expected citation or forbidden chunk that is not among the chunks', () => {
    const c = sampleCase();
    c.expected.mustCite.criterion = [['F-ffff']];
    c.expected.forbiddenChunkIds.push('F-eeee');

    expect(issuesOf(c)).toEqual([
      expect.stringContaining('unknown chunk F-ffff'),
      expect.stringContaining('unknown chunk F-eeee'),
    ]);
  });

  it('rejects a key fact or forbidden claim pattern that does not compile', () => {
    const c = sampleCase();
    c.expected.keyFacts[0]?.anyOf.push('C-023(');
    c.expected.forbiddenClaims = [{ claim: 'Desorden', pattern: '[desorden' }];

    expect(issuesOf(c)).toHaveLength(2);
    expect(issuesOf(c).every((i) => i.includes('invalid pattern'))).toBe(true);
  });

  it('requires the accepted finding types when the outcome is a finding', () => {
    const expected: Partial<EvalCase['expected']> = sampleCase().expected;
    delete expected.findingTypes;

    expect(issuesOf({ ...sampleCase(), expected })).toEqual([
      expect.stringContaining('findingTypes'),
    ]);
  });

  it('requires notes to be explicit: text or null', () => {
    const withoutNotes: Partial<EvalCase> = sampleCase();
    delete withoutNotes.notes;

    expect(issuesOf(withoutNotes)).toEqual([expect.stringContaining('notes')]);
    expect(parseEvalCase({ ...sampleCase(), notes: null }).ok).toBe(true);
  });

  it('builds the drafter request without aliases, traps or anything expected', () => {
    const c = sampleCase();
    const parsed = parseEvalCase(c);
    if (!parsed.ok) throw new Error(parsed.issues.join('\n'));

    const request = toDraftRequest(parsed.value);
    const sent = JSON.stringify(request);

    expect(request).toEqual({
      auditDate: c.auditDate,
      audit: {
        process: c.audit.process,
        objective: c.audit.objective,
        scope: c.audit.scope,
        criteria: c.audit.criteria,
      },
      notes: c.notes,
      chunks: c.chunks.map(({ chunkId, kind, source, text, ...rest }) => ({
        chunkId,
        kind,
        source,
        text,
        ...('validFrom' in rest ? { validFrom: rest.validFrom, validTo: rest.validTo } : {}),
      })),
    });
    for (const leak of [
      'E01',
      'L01',
      'T4',
      'nonconformity',
      'Opinión como hecho',
      'tarde|',
      'DEC-1083-2015:',
    ]) {
      expect(sent).not.toContain(leak);
    }
  });

  it('loads every case of a directory, sorted, and reports invalid files and duplicate ids by name', async () => {
    const valid = sampleCase();
    const other = { ...sampleCase(), id: 'c8-other' };

    const loaded = await loadEvalCases(
      await casesDir({ 'c9-sample.json': valid, 'c8-other.json': other }),
    );
    expect(loaded.ok && loaded.value.map((c) => c.id)).toEqual(['c8-other', 'c9-sample']);

    const invalid = await loadEvalCases(
      await casesDir({
        'c9-sample.json': valid,
        'c8-other.json': { ...valid, id: 'c8-other', kind: 'x' },
      }),
    );
    expect(invalid.ok ? [] : invalid.issues).toEqual([
      expect.stringMatching(/^c8-other\.json: kind/),
    ]);

    const broken = await casesDir({});
    await writeFile(join(broken, 'c9-sample.json'), '{ "id": ');
    const unreadable = await loadEvalCases(broken);
    expect(unreadable.ok ? [] : unreadable.issues).toEqual([
      expect.stringMatching(/^c9-sample\.json: /),
    ]);

    const misnamed = await loadEvalCases(await casesDir({ 'c7.json': valid }));
    expect(misnamed.ok ? [] : misnamed.issues).toEqual([
      'c7.json: the file name must be the case id (c9-sample.json)',
    ]);
  });
});
