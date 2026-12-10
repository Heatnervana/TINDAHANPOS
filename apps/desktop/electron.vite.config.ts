import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'electron-vite';

// build-info.json is written by tools/build-info.ts before every dev/build run (FR-052).
const buildInfo: unknown = JSON.parse(
  readFileSync(resolve(import.meta.dirname, 'build-info.json'), 'utf8'),
);
const define = { __TINDAHANPOS_BUILD__: JSON.stringify(buildInfo) };

// Workspace packages (@tindahanpos/*) are devDependencies, so they are bundled from TypeScript source.
// Only runtime dependencies (better-sqlite3, a native module) stay external and ship in node_modules.
export default defineConfig({
  main: {
    define,
    build: {
      rollupOptions: {
        input: {
          index: resolve(import.meta.dirname, 'src/main/index.ts'),
          // The core service runs in its own utilityProcess (research R-1): out/main/service.js.
          service: resolve(import.meta.dirname, 'src/service/index.ts'),
        },
      },
    },
  },
  preload: {
    define,
    build: {
      rollupOptions: {
        input: { index: resolve(import.meta.dirname, 'src/preload/index.ts') },
        // Sandboxed preloads cannot be ES modules.
        output: { format: 'cjs', entryFileNames: '[name].cjs' },
      },
    },
  },
  renderer: {
    define,
    plugins: [react(), tailwindcss()],
    build: {
      rollupOptions: {
        input: { index: resolve(import.meta.dirname, 'src/renderer/index.html') },
      },
    },
  },
});
