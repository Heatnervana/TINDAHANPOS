import { defineConfig } from 'vitest/config';

// S2/T044: timing runs on the dev PC. Run by hand (`npx vitest run --config vitest.perf.config.ts`);
// the numbers go to the evidence, they are not a pass/fail gate (ENV-B is the gate).
export default defineConfig({
  test: {
    name: 'perf',
    root: 'packages/service',
    include: ['perf/**/*.perf.ts'],
    environment: 'node',
    testTimeout: 600_000,
  },
});
