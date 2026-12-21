import { defineConfig } from 'vitest/config';

// Unit tests live in test/. The browser specs in e2e/ run under Playwright.
export default defineConfig({ test: { include: ['test/**/*.test.ts'] } });
