import { defineConfig, devices } from '@playwright/test';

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
  projects: [
    { name: 'desktop' },
    // Safari's engine. It needs system libraries that not every machine has, so CI runs it.
    ...(process.env.CI
      ? [
          {
            name: 'iphone',
            testMatch: /(pages|qr|try|twice)\.spec\.ts/,
            grep: /at 375 px|qr\.spec|one visitor/,
            use: devices['iPhone 15'],
          },
        ]
      : []),
    // The desks need Chromium's simulated passkeys. What a visitor plays without one runs in Firefox as well, except a test that prints a PDF.
    ...(process.env.CI || process.env.FIREFOX
      ? [
          {
            name: 'firefox',
            testMatch: /(pages|qr|check|try|twice)\.spec\.ts/,
            grep: /at 1280 px|every link to a place|(qr|check)\.spec|one visitor/,
            grepInvert: /names the pages/,
            use: devices['Desktop Firefox'],
          },
        ]
      : []),
  ],
  ...(local && {
    webServer: {
      command: 'pnpm -w demo',
      url: 'http://localhost:3000/api/config',
      timeout: 600_000,
      reuseExistingServer: true,
      stdout: 'pipe' as const,
    },
  }),
});
