import { defineConfig, mergeConfig } from 'vitest/config';
import viteConfig from './vite.config.ts';

export default mergeConfig(
  viteConfig,
  defineConfig({
    test: {
      name: 'web',
      environment: 'jsdom',
      include: ['src/**/*.test.tsx'],
      setupFiles: ['src/test/setup.ts'],
      // Above the wait of a single query (src/test/setup.ts), so that one reports what is missing.
      testTimeout: 15_000,
      // West of UTC, a date-only string parsed as UTC midnight shows the previous day: the
      // reminder tests must catch that on any machine.
      env: { TZ: 'America/Bogota' },
    },
  }),
);
