import { fileURLToPath } from 'node:url';
import { defineConfig, devices } from '@playwright/test';

// The auditor's password comes from the local .env, so it never lands in the repository.
process.loadEnvFile(fileURLToPath(new URL('../../.env', import.meta.url)));

const webOrigin = 'http://localhost:5173';

export default defineConfig({
  testDir: 'e2e',
  forbidOnly: true,
  // In parallel the suite goes over the requests the API takes from one address in a minute.
  workers: 1,
  reporter: 'list',
  use: { baseURL: webOrigin, trace: 'retain-on-failure' },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: [
    {
      command: 'pnpm dev:api',
      cwd: '../..',
      url: 'http://127.0.0.1:3100/health',
      reuseExistingServer: true,
    },
    { command: 'pnpm dev', url: webOrigin, reuseExistingServer: true },
  ],
});
