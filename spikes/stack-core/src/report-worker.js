'use strict';
// THROWAWAY SPIKE: report on its own read-only connection in a worker thread (WAL allows concurrent readers).
const { parentPort, workerData } = require('worker_threads');
const Database = require('better-sqlite3');

const t0 = Date.now();
const db = new Database(workerData.dbPath, { readonly: true });
const rows = db.prepare(workerData.sql).all();
db.close();
parentPort.postMessage({ rows: rows.length, ms: Date.now() - t0, where: 'worker thread' });
