import { defineConfig } from 'vitest/config';

// Fault-injection harnesses (T027): slow, so they run with `npm run fault`, not `npm test`.
export default defineConfig({
  test: {
    name: 'fault',
    root: 'tools/fault',
    include: ['**/*.fault.ts'],
    environment: 'node',
    fileParallelism: false,
  },
});
