import { execFile, spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const run = promisify(execFile);
const repoRoot = resolve(import.meta.dirname, '../..');

describe('workspace packages run without a build step', () => {
  let consumerDir: string;

  // Mirrors how pnpm links a workspace dependency: a symlink under node_modules/@app.
  beforeAll(async () => {
    consumerDir = await mkdtemp(join(tmpdir(), 'strip-types-'));
    await mkdir(join(consumerDir, 'node_modules/@app'), { recursive: true });
    for (const moduleName of ['audits', 'platform']) {
      await symlink(
        join(repoRoot, 'modules', moduleName),
        join(consumerDir, 'node_modules/@app', moduleName),
      );
    }
    await writeFile(
      join(consumerDir, 'main.ts'),
      [
        "import * as auditsContracts from '@app/audits/contracts';",
        "import * as platformApplication from '@app/platform/application';",
        'const loaded: object[] = [auditsContracts, platformApplication];',
        'console.log(loaded.length);',
      ].join('\n'),
    );
    await writeFile(join(consumerDir, 'package.json'), '{"type":"module"}');
  });

  afterAll(async () => {
    await rm(consumerDir, { recursive: true, force: true });
  });

  it('imports module subpaths by package name and executes them with node', async () => {
    const { stdout } = await run(process.execPath, ['main.ts'], { cwd: consumerDir });
    expect(stdout.trim()).toBe('2');
  });

  // Slow by nature (it runs tsc in a child process): in a full parallel run it outgrows 5 s.
  it('rejects an enum because the syntax is not erasable', { timeout: 15_000 }, () => {
    const tsc = join(repoRoot, 'node_modules/typescript/bin/tsc');
    const project = join(repoRoot, 'tooling/runtime/fixtures/enum/tsconfig.json');
    const result = spawnSync(process.execPath, [tsc, '--noEmit', '-p', project], {
      encoding: 'utf8',
    });
    expect(result.status).not.toBe(0);
    expect(result.stdout).toContain('erasableSyntaxOnly');
  });
});
