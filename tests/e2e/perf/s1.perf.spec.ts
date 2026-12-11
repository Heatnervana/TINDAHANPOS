// S1/T071 (SC-002, plan "round-trip p95 < 50 ms for S1 writes"), dev-PC part. A store with one year of
// synthetic history (250,000 chained audit entries, tools/fixtures) is opened by the built app:
// - cold start: from launching the app to the sign-in screen, 5 times (the first run reads the file
//   from disk; the later ones find it in the Windows file cache);
// - unlock: from pressing Enter on the lock screen to the signed-in screen, 10 times;
// - round trip: settings.update (an S1 write with its audit entry) and two reads, sent through the
//   real preload bridge and IPC, 200 times each.
// Synthetic data only. The figures go to evidence/perf.md; the gate itself is ENV-B.
import { newUuidV7 } from '@tindahanpos/contracts';
import { expect, test } from '@playwright/test';
import { cpSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { launchApp } from '../support/app.ts';

// Step 1 (packages/service/perf/s1-fixture.perf.ts) builds the store into TPOS_PERF_ROOT.
const prepared = process.env['TPOS_PERF_ROOT'];

const stats = (ms: number[]) => {
  const s = [...ms].sort((a, b) => a - b);
  const at = (q: number) => s[Math.min(s.length - 1, Math.ceil(s.length * q) - 1)]!;
  return {
    n: s.length,
    p50: +at(0.5).toFixed(1),
    p95: +at(0.95).toFixed(1),
    max: +s.at(-1)!.toFixed(1),
  };
};

test('S1 timings with 250,000 audit entries (dev PC)', async () => {
  test.skip(!prepared, 'Set TPOS_PERF_ROOT to the folder built by step 1');
  const owner = JSON.parse(readFileSync(path.join(prepared!, 'owner.json'), 'utf8')) as {
    userId: string;
    displayName: string;
    password: string;
  };
  const PASSWORD = owner.password;
  // A fresh copy, so the prepared store stays as built.
  const work = mkdtempSync(path.join(tmpdir(), 'tindahanpos perf '));
  const root = path.join(work, 'data');
  cpSync(path.join(prepared!, 'data'), root, { recursive: true });
  try {
    // Cold start to the sign-in screen.
    const starts: number[] = [];
    for (let i = 0; i < 5; i++) {
      const t = performance.now();
      const app = await launchApp(root);
      const page = await app.app.firstWindow();
      await expect(page.getByTestId('sign-in')).toBeVisible({ timeout: 60_000 });
      starts.push(performance.now() - t);
      await app.close({ keepData: true });
    }
    console.warn(`cold start ms: ${JSON.stringify(starts.map((x) => Math.round(x)))}`);

    const app = await launchApp(root);
    try {
      const page = await app.app.firstWindow();
      await page.getByTestId('user-row').filter({ hasText: owner.displayName }).click();
      await page.keyboard.type(PASSWORD);
      await page.keyboard.press('Enter');
      await expect(page.getByTestId('signed-in-as')).toBeVisible();

      // Unlock: Enter on the lock screen → the signed-in screen.
      const unlocks: number[] = [];
      for (let i = 0; i < 10; i++) {
        await page.keyboard.press('Control+L');
        await expect(page.getByRole('heading', { name: 'Screen locked' })).toBeVisible();
        await expect(page.getByTestId('secret')).toBeFocused();
        await page.keyboard.type(PASSWORD);
        const t = performance.now();
        await page.keyboard.press('Enter');
        await expect(page.getByTestId('signed-in-as')).toBeVisible();
        unlocks.push(performance.now() - t);
      }

      // Round trips through the preload bridge, timed inside the window.
      const opIds = Array.from({ length: 200 }, () => newUuidV7());
      const trips = await page.evaluate(
        async ({ userId, secret, opIds }) => {
          const signIn = await window.pos.invoke({
            opId: opIds[0]!,
            type: 'auth.signIn',
            v: 1,
            payload: { userId, secret },
          });
          if (signIn.status !== 'ok') throw new Error(JSON.stringify(signIn));
          const session = (signIn.result as { session: { token: string } }).session.token;
          const timeIt = async (req: () => Parameters<typeof window.pos.invoke>[0]) => {
            const t = performance.now();
            const r = await window.pos.invoke(req());
            if (r.status !== 'ok') throw new Error(JSON.stringify(r));
            return performance.now() - t;
          };
          const writes: number[] = [];
          const people: number[] = [];
          const audit: number[] = [];
          for (let i = 1; i < opIds.length; i++) {
            writes.push(
              await timeIt(() => ({
                opId: opIds[i]!,
                type: 'settings.update',
                v: 1,
                session,
                payload: { idleLockMinutes: 5 + (i % 2) },
              })),
            );
            people.push(
              await timeIt(() => ({ type: 'auth.listUsers', v: 1, session, payload: {} })),
            );
            audit.push(
              await timeIt(() => ({ type: 'audit.query', v: 1, session, payload: { page: 0 } })),
            );
          }
          return { writes, people, audit };
        },
        { userId: owner.userId, secret: PASSWORD, opIds },
      );
      const report = {
        coldStartMs: stats(starts),
        unlockMs: stats(unlocks),
        settingsUpdateMs: stats(trips.writes),
        listUsersMs: stats(trips.people),
        auditQueryFirstPageMs: stats(trips.audit),
      };
      console.warn(JSON.stringify(report, null, 2));
      // Dev-PC sanity only; the gate is ENV-B.
      expect(report.coldStartMs.max).toBeLessThan(5000);
      expect(report.unlockMs.max).toBeLessThan(1000);
      expect(report.settingsUpdateMs.p95).toBeLessThan(50);
    } finally {
      await app.close({ keepData: true });
    }
  } finally {
    rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});
