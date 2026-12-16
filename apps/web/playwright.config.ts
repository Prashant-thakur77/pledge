import { defineConfig } from '@playwright/test';

const local = !process.env.SITE_URL;
export default defineConfig({
  testDir: 'e2e',
  timeout: 180_000,
  expect: { timeout: 60_000 },
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['github']] : 'list',
  use: { baseURL: process.env.SITE_URL ?? 'http://localhost:3000', trace: 'retain-on-failure' },
  ...(local && {
    webServer: {
      command: 'node ../../scripts/demo.ts', url: 'http://localhost:3000/api/config', timeout: 600_000, reuseExistingServer: true, stdout: 'pipe' as const,
    },
  }),
});
