// S1/T071 step 1 of 2: builds the data folder for tests/e2e/perf/s1.perf.spec.ts. A store with one
// year of synthetic history (250,000 chained audit entries from tools/fixtures) and one owner whose
// password is synthetic. Runs only when TPOS_PERF_ROOT names an empty folder:
//   TPOS_PERF_ROOT=<folder> npx vitest run --config vitest.perf.config.ts perf/s1-fixture
// (from the repo root). Vitest is used because the store's migrations are imported as raw SQL.
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { openStore, verifyChain } from '@tindahanpos/store-sqlite';
import { describe, expect, it } from 'vitest';
import { loadFixtureStore } from '../../../tools/fixtures/load.ts';
import { hashSecret } from '../src/secrets.ts';

const out = process.env['TPOS_PERF_ROOT'];
const AUDIT = 250_000;
export const PERF_PASSWORD = 'synthetic-perf-pass-1';

describe.skipIf(!out)('S1 timing fixture (T071)', () => {
  it(`builds a store with ${AUDIT} audit entries`, () => {
    const root = path.join(out!, 'data');
    const built = path.join(out!, 'fixture.db');
    const t0 = Date.now();
    const { storeId, audit } = loadFixtureStore(built, {
      seed: 20261210,
      auditEntries: AUDIT,
      endUtc: '2026-12-01T00:00:00.000Z',
    });
    expect(audit).toBe(AUDIT);
    const db = openStore(built);
    const owner = db
      .prepare(
        "SELECT user_id, display_name FROM app_user WHERE role = 'owner' AND active = 1 ORDER BY username LIMIT 1",
      )
      .get() as { user_id: string; display_name: string };
    db.prepare(
      "UPDATE app_user SET secret_kind = 'password', secret_hash = ? WHERE user_id = ?",
    ).run(hashSecret(PERF_PASSWORD), owner.user_id);
    db.close();
    mkdirSync(path.join(root, 'stores', storeId), { recursive: true });
    copyFileSync(built, path.join(root, 'stores', storeId, 'store.db'));
    mkdirSync(path.join(root, 'config'), { recursive: true });
    writeFileSync(
      path.join(root, 'config', 'machine.json'),
      JSON.stringify({ activeStoreId: storeId }),
    );
    writeFileSync(
      path.join(out!, 'owner.json'),
      JSON.stringify({
        userId: owner.user_id,
        displayName: owner.display_name,
        password: PERF_PASSWORD,
      }),
    );
    console.warn(`fixture: ${audit} audit entries in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  });

  it('times the startup checks on that store', () => {
    const built = path.join(out!, 'fixture.db');
    const db = openStore(built);
    try {
      const time = (fn: () => unknown) => {
        const t = process.hrtime.bigint();
        const r = fn();
        return { ms: Math.round(Number(process.hrtime.bigint() - t) / 1e6), r };
      };
      const quick = time(() => db.pragma('quick_check', { simple: true }));
      const chain = time(() => verifyChain(db));
      const tail = time(() => verifyChain(db, { fromSeq: 249_001 }));
      expect(quick.r).toBe('ok');
      expect(chain.r).toMatchObject({ ok: true });
      console.warn(
        `startup checks: quick_check ${quick.ms} ms; whole chain ${chain.ms} ms; last 1,000 entries ${tail.ms} ms`,
      );
    } finally {
      db.close();
    }
  });
});
