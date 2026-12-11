import { defineConfig } from '@playwright/test';

// S1/T071 timings (dev PC part). Not part of `npm run e2e`: run it on purpose with
// `npx playwright test -c playwright.perf.config.ts`. The gate is the minimum PC (ENV-B).
export default defineConfig({
  testDir: './perf',
  timeout: 20 * 60_000,
  workers: 1,
  reporter: [['list']],
});
