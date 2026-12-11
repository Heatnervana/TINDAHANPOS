import { defineConfig } from 'vitest/config';

// One project per package (T008). Persistence and service tests use real SQLite files, not mocks.
const pkg = (name: string) => ({
  test: {
    name,
    root: `packages/${name}`,
    include: ['test/**/*.test.ts'],
    environment: 'node' as const,
    // Service tests build real stores and hash real passwords (scrypt); under a full parallel run
    // on the dev PC some took 6–10 s, so 5 s timed out without a defect (handoff, S2 review).
    ...(name === 'service' ? { testTimeout: 20_000 } : {}),
  },
});

export default defineConfig({
  test: {
    passWithNoTests: true,
    projects: [
      pkg('contracts'),
      pkg('domain'),
      pkg('service'),
      pkg('store-sqlite'),
      {
        test: {
          name: 'desktop',
          root: 'apps/desktop',
          include: ['src/renderer/**/*.test.ts'],
          environment: 'node',
        },
      },
      {
        test: {
          name: 'tools',
          root: 'tools',
          include: ['**/test/**/*.test.ts'],
          environment: 'node',
        },
      },
    ],
  },
});
