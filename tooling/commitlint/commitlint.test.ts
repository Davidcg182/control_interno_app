import { resolve } from 'node:path';
import load from '@commitlint/load';
import lint from '@commitlint/lint';
import type { LintOptions } from '@commitlint/types';
import { beforeAll, describe, expect, it } from 'vitest';

const repoRoot = resolve(import.meta.dirname, '../..');

describe('commit message convention', () => {
  let check: (message: string) => ReturnType<typeof lint>;

  beforeAll(async () => {
    const config = await load({}, { cwd: repoRoot });
    // The loader types the preset's parser options as unknown; config-conventional provides them.
    const options = (
      config.parserPreset ? { parserOpts: config.parserPreset.parserOpts } : {}
    ) as LintOptions;
    check = (message) => lint(message, config.rules, options);
  });

  it.each([
    'feat(audits): create empty audit',
    'chore: bootstrap monorepo',
    'fix(extractor): handle empty pdf',
  ])('accepts "%s"', async (message) => {
    const report = await check(message);
    expect(report.errors).toEqual([]);
    expect(report.valid).toBe(true);
  });

  it.each([
    ['arreglos varios', 'type-empty'],
    ['feat(foo): x', 'scope-enum'],
    ['Feat: X', 'type-case'],
  ])('rejects "%s" with rule %s', async (message, rule) => {
    const report = await check(message);
    expect(report.valid).toBe(false);
    expect(report.errors.map((error) => error.name)).toContain(rule);
  });
});
