import { defineConfig } from '@playwright/test';

// Specs drive the built (unpackaged) app in apps/desktop/out. Playwright needs Electron's debugging
// switches, which the fused, packaged build refuses by design (ADR-0001 amendment 5). Packaged-build
// security is checked separately against the installer (see specs/001-store-foundation/evidence/spk-15.md).
export default defineConfig({
  testDir: './specs',
  timeout: 60_000,
  workers: 1,
  reporter: [['list']],
  use: { trace: 'retain-on-failure' },
});
