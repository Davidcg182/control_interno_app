import { fileURLToPath } from 'node:url';
import { defineConfig, devices } from '@playwright/test';

// The auditor's password comes from the local .env, so it never lands in the repository.
process.loadEnvFile(fileURLToPath(new URL('../../.env', import.meta.url)));

const webOrigin = 'http://localhost:5173';

export default defineConfig({
  testDir: 'e2e',
  forbidOnly: true,
  reporter: 'list',
  use: { baseURL: webOrigin, trace: 'retain-on-failure' },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: [
    {
      command: 'pnpm dev:api',
      cwd: '../..',
      url: 'http://127.0.0.1:3000/health',
      reuseExistingServer: true,
    },
    { command: 'pnpm dev', url: webOrigin, reuseExistingServer: true },
  ],
});
