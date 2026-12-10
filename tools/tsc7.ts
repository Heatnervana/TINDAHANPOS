// Runs the TypeScript 7 (native) compiler. The `typescript` package itself stays on 6.x because
// lint tooling needs the compiler API, which TS 7.0 does not expose (ADR-0001, research R-8).
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);
const pkgJson = require.resolve('typescript7/package.json');
const bin = path.join(path.dirname(pkgJson), 'bin', 'tsc');
const result = spawnSync(process.execPath, [bin, ...process.argv.slice(2)], { stdio: 'inherit' });
process.exit(result.status ?? 1);
