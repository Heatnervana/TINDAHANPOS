// T050: the screens shown when the store is not opened (AC-602, AC-603, AC-604), in the real app.
// A store is set up through the UI, the app is closed, and the store file is then changed: its data
// version (PRAGMA user_version) is set higher (refused) or back to 1 (the upgrade to 2 then fails,
// because its column is already there), or the file is overwritten (recovery). Each time the file
// must be left exactly as it was.
// The app's quit stops the service without closing the database, so a committed WAL is left beside
// the store; it is merged first (by SQLite, as any next start would), so the hash covers only what
// the start under test does.
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { launchApp } from '../support/app.ts';
import { setUpStore } from '../support/setup.ts';

// The schema version this build upgrades to: one per migration file.
const LATEST = readdirSync(
  path.resolve(import.meta.dirname, '../../../packages/store-sqlite/migrations'),
).filter((f) => f.endsWith('.sql')).length;

type Sqlite = new (file: string) => {
  pragma: (sql: string) => unknown;
  close: () => void;
};
const Database = createRequire(
  path.resolve(import.meta.dirname, '..', '..', '..', 'packages', 'store-sqlite', 'package.json'),
)('better-sqlite3') as Sqlite;

const sha = (file: string) => createHash('sha256').update(readFileSync(file)).digest('hex');
/** The store file and its WAL: a write in a problem mode would sit in the WAL (review 12). */
const state = (file: string) => {
  const wal = `${file}-wal`;
  return `${sha(file)}:${existsSync(wal) && statSync(wal).size > 0 ? sha(wal) : '-'}`;
};

/** Sets up a store, closes the app and returns its data folder and store file. */
async function storeOnDisk(): Promise<{ dataDir: string; file: string }> {
  const { app, dataDir, close } = await launchApp();
  await setUpStore(await app.firstWindow());
  await close({ keepData: true });
  const [storeId = ''] = readdirSync(path.join(dataDir, 'stores'));
  const file = path.join(dataDir, 'stores', storeId, 'store.db');
  settle(file);
  return { dataDir, file };
}

/** Merges the WAL into the store file (closing the last connection removes it). */
function settle(file: string, dataVersion?: number): void {
  const db = new Database(file);
  db.pragma('wal_checkpoint(TRUNCATE)');
  if (dataVersion !== undefined) db.pragma(`user_version = ${dataVersion}`);
  db.close();
}

/** Opens the app on `dataDir`, runs `check`, closes it, and proves the store file is unchanged. */
async function problemScreen(
  dataDir: string,
  file: string,
  check: (page: Page) => Promise<void>,
): Promise<void> {
  const before = state(file);
  const { app, close } = await launchApp(dataDir);
  try {
    const page = await app.firstWindow();
    await check(page);
    // No navigation and no sign-in are offered; only the explanation.
    await expect(page.getByRole('button')).toHaveCount(0);
  } finally {
    await close({ keepData: true });
  }
  try {
    expect(state(file)).toBe(before);
  } finally {
    rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

test('a store from a newer version is refused and left unchanged (AC-603)', async () => {
  const { dataDir, file } = await storeOnDisk();
  settle(file, 99);
  await problemScreen(dataDir, file, async (page) => {
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      'This store needs a newer TindahanPOS',
    );
    await expect(page.getByTestId('store-problem')).toHaveAttribute('data-reason', 'newerSchema');
    await expect(page.getByTestId('store-problem')).toContainText('data version 99');
    await expect(page.getByTestId('app-mode')).toHaveAttribute('data-mode', 'refused');
    await expect(page.getByTestId('store-file')).toHaveText(file);
  });
});

test('a failed upgrade says the data is unchanged and where the safety copy is (AC-602)', async () => {
  const { dataDir, file } = await storeOnDisk();
  settle(file, 1);
  await problemScreen(dataDir, file, async (page) => {
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      'The update could not be finished',
    );
    await expect(page.getByTestId('store-problem')).toHaveAttribute('data-reason', 'migration');
    await expect(page.getByTestId('data-safe')).toBeVisible();
    const snapshot = page.getByTestId('snapshot-path');
    await expect(snapshot).toContainText(path.join(path.dirname(file), 'snapshots'));
    await expect(snapshot).toContainText(
      new RegExp(`pre-migration-1-${LATEST}-\\d{8}T\\d{6}Z\\.db$`),
    );
  });
});

test('a damaged store opens recovery mode and is never overwritten (AC-604)', async () => {
  const { dataDir, file } = await storeOnDisk();
  writeFileSync(file, 'not a database '.repeat(500));
  await problemScreen(dataDir, file, async (page) => {
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      'TindahanPOS cannot open the store',
    );
    await expect(page.getByTestId('store-problem')).toHaveAttribute('data-reason', 'unreadable');
    await expect(page.getByTestId('app-mode')).toHaveAttribute('data-mode', 'recovery');
    await expect(page.getByTestId('store-file')).toHaveText(file);
  });
});
