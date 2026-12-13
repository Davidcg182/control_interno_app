import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { cruise, type IConfiguration, type IViolation } from 'dependency-cruiser';
import { beforeAll, describe, expect, it } from 'vitest';

const repoRoot = resolve(import.meta.dirname, '../..');
const fixturesRoot = resolve(import.meta.dirname, 'fixtures');
const config = createRequire(import.meta.url)(
  resolve(repoRoot, '.dependency-cruiser.cjs'),
) as IConfiguration;

async function violationsIn(baseDir: string, paths: string[]): Promise<IViolation[]> {
  const result = await cruise(paths, {
    ...config.options,
    ruleSet: { forbidden: config.forbidden ?? [] },
    validate: true,
    baseDir,
  });
  if (typeof result.output === 'string') throw new Error('Expected a structured cruise result');
  return result.output.summary.violations;
}

const rejected: [from: string, rule: string][] = [
  ['modules/a/domain/imports-infrastructure.ts', 'domain-only-kernel'],
  ['modules/a/domain/imports-npm.ts', 'domain-only-kernel'],
  ['modules/a/application/imports-infrastructure.ts', 'application-inward'],
  ['modules/a/application/imports-contracts.ts', 'application-inward'],
  ['modules/a/application/imports-npm.ts', 'application-no-npm'],
  ['modules/a/domain/imports-module-b.ts', 'no-cross-module'],
  ['modules/a/application/imports-module-b.ts', 'no-cross-module'],
  ['modules/a/infrastructure/imports-module-b.ts', 'no-cross-module'],
  ['modules/a/contracts/imports-module-b.ts', 'no-cross-module'],
  ['modules/a/application/imports-module-b-by-name.ts', 'no-unresolvable'],
  ['apps/web/imports-application.ts', 'web-only-contracts'],
  ['apps/web/imports-application.tsx', 'web-only-contracts'],
  ['apps/web/imports-kernel.ts', 'web-only-contracts'],
  ['apps/api/src/routes/imports-infrastructure.ts', 'api-infrastructure-only-root'],
  ['apps/api/src/routes/imports-domain.ts', 'api-no-domain'],
  ['packages/kernel/imports-npm.ts', 'kernel-no-external'],
  ['packages/database/imports-module.ts', 'packages-no-inward'],
  ['modules/a/application/cycle-left.ts', 'no-circular'],
  ['evaluation/imports-domain.ts', 'evaluation-public-entries'],
  ['evaluation/imports-infrastructure.ts', 'evaluation-public-entries'],
  ['evaluation/imports-app.ts', 'evaluation-public-entries'],
  ['modules/a/application/imports-evaluation.ts', 'no-evaluation-inward'],
  ['packages/database/imports-evaluation.ts', 'no-evaluation-inward'],
];

const accepted = [
  'modules/a/domain/imports-kernel.ts',
  'modules/a/application/imports-domain.ts',
  'modules/a/infrastructure/imports-application.ts',
  'apps/web/imports-contracts.ts',
  'apps/web/imports-component.tsx',
  'apps/api/src/composition-root.ts',
  'apps/api/src/routes/imports-application.ts',
  'evaluation/imports-application.ts',
  'evaluation/imports-contracts.ts',
];

describe('module boundaries', () => {
  let violations: IViolation[];

  beforeAll(async () => {
    violations = await violationsIn(fixturesRoot, ['modules', 'apps', 'packages', 'evaluation']);
  });

  it.each(rejected)('rejects %s with rule %s', (from, rule) => {
    const rulesHit = violations.filter((v) => v.from === from).map((v) => v.rule.name);
    expect(rulesHit).toContain(rule);
  });

  it.each(accepted)('accepts %s', (from) => {
    expect(violations.filter((v) => v.from === from)).toEqual([]);
  });

  // Slow by nature (it parses the whole repository): in a full parallel run it outgrows 5 s.
  it('finds no violations in the real repository', { timeout: 15_000 }, async () => {
    expect(await violationsIn(repoRoot, ['modules', 'packages', 'apps', 'evaluation'])).toEqual([]);
  });
});
