import { defineConfig } from 'vitest/config';

const fixtures = 'tooling/**/fixtures/**';

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'unit',
          include: ['{modules,packages,apps,evaluation,tooling}/**/*.test.ts'],
          exclude: ['**/node_modules/**', fixtures, '**/*.int.test.ts', 'apps/web/**'],
          // Some start processes, which takes seconds on a loaded machine.
          testTimeout: 30_000,
        },
      },
      {
        test: {
          name: 'integration',
          include: ['{modules,packages,apps}/**/*.int.test.ts'],
          exclude: ['**/node_modules/**'],
          globalSetup: [
            'packages/database/test/global-setup.ts',
            'packages/storage/test/global-setup.ts',
          ],
          testTimeout: 30_000,
        },
      },
      'apps/web/vitest.config.ts',
    ],
  },
});
