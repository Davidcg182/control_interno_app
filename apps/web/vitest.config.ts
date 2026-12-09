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
      // West of UTC, a date-only string parsed as UTC midnight shows the previous day: the
      // reminder tests must catch that on any machine.
      env: { TZ: 'America/Bogota' },
    },
  }),
);
