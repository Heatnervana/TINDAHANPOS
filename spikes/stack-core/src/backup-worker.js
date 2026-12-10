'use strict';
// THROWAWAY SPIKE: online backup on its own connection in a worker thread, then verify.
const { parentPort, workerData } = require('worker_threads');
const fs = require('fs');
const Database = require('better-sqlite3');
(async () => {
  const t0 = Date.now();
  const src = new Database(workerData.dbPath, { readonly: true });
  await src.backup(workerData.dest);
  src.close();
  const check = new Database(workerData.dest);
  check.pragma('journal_mode = DELETE'); // backup copies inherit WAL; make the copy one self-contained file
  const integrity = check.pragma('integrity_check', { simple: true });
  check.close();
  const bytes = fs.statSync(workerData.dest).size;
  fs.unlinkSync(workerData.dest);
  parentPort.postMessage({ ms: Date.now() - t0, bytes, integrity, where: 'worker thread' });
})().catch((e) => { throw e; });
