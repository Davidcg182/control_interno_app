import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['{modules,packages,apps,tooling}/**/*.test.ts'],
    exclude: ['**/node_modules/**', 'tooling/**/fixtures/**'],
  },
});
