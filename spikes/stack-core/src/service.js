'use strict';
// THROWAWAY SPIKE service host (utilityProcess). Plain Node: no 'electron' import.
const path = require('path');
const fs = require('fs');
const { Worker } = require('worker_threads');
const Database = require('better-sqlite3');

let db;
let dbPath;

function openDb(dataDir) {
  fs.mkdirSync(dataDir, { recursive: true });
  dbPath = path.join(dataDir, 'store spike.db');
  db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('synchronous = FULL');
  db.pragma('foreign_keys = ON');
  db.exec(`
    create table if not exists product(id integer primary key, barcode text unique not null, name text not null, price_centavos integer not null);
    create table if not exists sale_line(id integer primary key, sale_id integer not null, product_id integer not null, qty_milli integer not null, amount_centavos integer not null, at_utc text not null);
    create table if not exists op_write(id integer primary key, op_id text not null, note text);
    create table if not exists operation_result(op_id text primary key, type text not null, result_json text not null, committed_at_utc text not null);
  `);
}

function seed(lines) {
  const have = db.prepare('select count(*) n from sale_line').get().n;
  if (have >= lines) return { seeded: 0, total: have };
  const insP = db.prepare('insert or ignore into product(id, barcode, name, price_centavos) values (?,?,?,?)');
  const insL = db.prepare('insert into sale_line(sale_id, product_id, qty_milli, amount_centavos, at_utc) values (?,?,?,?,?)');
  const t0 = Date.now();
  db.transaction(() => {
    for (let i = 1; i <= 2000; i++) insP.run(i, String(4800000000000 + i), `Item ${i}`, 500 + (i % 300) * 25);
    for (let i = have; i < lines; i++) {
      const pid = 1 + (i * 7919) % 2000;
      const day = new Date(Date.UTC(2026, 0, 1) + (i % 340) * 86400000).toISOString();
      insL.run(Math.floor(i / 4), pid, 1000 * (1 + (i % 3)), (500 + (pid % 300) * 25) * (1 + (i % 3)), day);
    }
  })();
  return { seeded: lines - have, total: lines, ms: Date.now() - t0 };
}

function reportSql() {
  return `select substr(l.at_utc,1,10) d, p.name, sum(l.qty_milli) q, sum(l.amount_centavos) a, count(*) n
          from sale_line l join product p on p.id = l.product_id group by d, p.id order by a desc`;
}

function runReportInline() {
  const t0 = Date.now();
  const rows = db.prepare(reportSql()).all();
  return { rows: rows.length, ms: Date.now() - t0, where: 'service thread' };
}

function runReportInWorker() {
  return new Promise((resolve, reject) => {
    const w = new Worker(path.join(__dirname, 'report-worker.js'), { workerData: { dbPath, sql: reportSql() } });
    w.once('message', resolve);
    w.once('error', reject);
  });
}

async function backup(dest) {
  dest = dest || path.join(path.dirname(dbPath), `backup ${Date.now()}.db`);
  const t0 = Date.now();
  await db.backup(dest);
  const check = new Database(dest);
  check.pragma('journal_mode = DELETE'); // backup copies inherit WAL; make the copy one self-contained file
  const integrity = check.pragma('integrity_check', { simple: true });
  check.close();
  const bytes = fs.statSync(dest).size;
  fs.unlinkSync(dest);
  return { ms: Date.now() - t0, bytes, integrity };
}

function backupInWorker() {
  const dest = path.join(path.dirname(dbPath), `backup w ${Date.now()}.db`);
  return new Promise((resolve, reject) => {
    const w = new Worker(path.join(__dirname, 'backup-worker.js'), { workerData: { dbPath, dest } });
    w.once('message', resolve);
    w.once('error', reject);
  });
}

const writeTx = () => db.transaction((opId, note) => {
  const prior = db.prepare('select result_json from operation_result where op_id = ?').get(opId);
  if (prior) return { ...JSON.parse(prior.result_json), replayed: true };
  const id = db.prepare('insert into op_write(op_id, note) values (?, ?)').run(opId, note).lastInsertRowid;
  const result = { writeId: Number(id) };
  db.prepare('insert into operation_result(op_id, type, result_json, committed_at_utc) values (?,?,?,?)')
    .run(opId, 'spike.write', JSON.stringify(result), new Date().toISOString());
  return result;
});

async function handle(msg) {
  switch (msg.type) {
    case 'scan': {
      const p = db.prepare('select id, name, price_centavos from product where barcode = ?').get(msg.barcode);
      return p ? { found: true, ...p } : { found: false };
    }
    case 'seed': return seed(msg.lines);
    case 'report': return msg.mode === 'inline' ? runReportInline() : runReportInWorker();
    case 'backup': return msg.inWorker ? backupInWorker() : backup(msg.dest);
    case 'write': return writeTx()(msg.opId, msg.note || '');
    case 'counts': return { writes: db.prepare('select count(*) n from op_write').get().n, results: db.prepare('select count(*) n from operation_result').get().n };
    case 'native': return { pid: process.pid, nativeFilesLoaded: process.report.getReport().sharedObjects.filter((p) => p.toLowerCase().endsWith('.node')), sqlite: db.prepare('select sqlite_version() v').get().v, journal: db.pragma('journal_mode', { simple: true }), synchronous: db.pragma('synchronous', { simple: true }) };
    default: throw new Error(`unknown type ${msg.type}`);
  }
}

process.parentPort.once('message', (e) => {
  openDb(e.data.dataDir);
  const [port] = e.ports;
  port.on('message', async ({ data }) => {
    try { port.postMessage({ id: data.id, ok: true, result: await handle(data) }); }
    catch (err) { port.postMessage({ id: data.id, ok: false, error: String(err && err.message) }); }
  });
  port.start();
});
