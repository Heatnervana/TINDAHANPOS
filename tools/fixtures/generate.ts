// CLI: node tools/fixtures/generate.ts [--audit 250000] [--seed 20261210] [--out tools/fixtures/out/default]
// Writes users.ndjson, audit.ndjson and manifest.json (counts + sha256) into --out (git-ignored).
import { createHash } from 'node:crypto';
import { createWriteStream, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { generateAudit, generateUsers, type DatasetOptions } from './dataset.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const { values } = parseArgs({
  options: {
    audit: { type: 'string', default: '250000' },
    seed: { type: 'string', default: '20261210' },
    out: { type: 'string', default: path.join(root, 'tools', 'fixtures', 'out', 'default') },
    end: { type: 'string', default: '2026-12-01T00:00:00.000Z' },
  },
});

const opts: DatasetOptions = {
  seed: Number(values.seed),
  auditEntries: Number(values.audit),
  endUtc: values.end,
};
if (!Number.isInteger(opts.seed) || !Number.isInteger(opts.auditEntries) || opts.auditEntries < 1) {
  throw new Error('--seed and --audit must be positive integers');
}
mkdirSync(values.out, { recursive: true });

const users = generateUsers(opts);
const usersFile = path.join(values.out, 'users.ndjson');
writeFileSync(usersFile, users.map((u) => JSON.stringify(u)).join('\n') + '\n');

const auditFile = path.join(values.out, 'audit.ndjson');
const stream = createWriteStream(auditFile);
let count = 0;
for (const row of generateAudit(opts, users)) {
  if (!stream.write(JSON.stringify(row) + '\n'))
    await new Promise<void>((r) => stream.once('drain', () => r()));
  count++;
}
await new Promise<void>((resolve, reject) =>
  stream.end((err?: Error | null) => (err ? reject(err) : resolve())),
);

const sha = (f: string) => createHash('sha256').update(readFileSync(f)).digest('hex');
const manifest = {
  generator: 'tools/fixtures/generate.ts',
  synthetic: true,
  options: opts,
  users: { file: 'users.ndjson', count: users.length, sha256: sha(usersFile) },
  audit: { file: 'audit.ndjson', count, sha256: sha(auditFile) },
};
writeFileSync(path.join(values.out, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
console.log(`${users.length} users, ${count} audit entries -> ${values.out}`);
