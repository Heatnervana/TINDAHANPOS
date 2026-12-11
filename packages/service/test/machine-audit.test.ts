// T051: machine-audit.log (research R-14): events that cannot go into a store database (recovery mode,
// failed upgrades, service starts before the store opens). Append-only JSON lines, hash-chained like
// audit_entry, never rotated.
import { appendFileSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { MachineAuditLog, verifyMachineAudit } from '../src/index.ts';
import { fakeClock } from './store-fixture.ts';
import { tempDir } from './helpers.ts';

const lines = (file: string) => readFileSync(file, 'utf8').split('\n').filter(Boolean);

describe('machine-audit.log (T051)', () => {
  it('chains entries, and a restarted writer continues the chain', () => {
    const dir = tempDir();
    const file = path.join(dir, 'machine-audit.log');
    const clock = fakeClock();
    const log = new MachineAuditLog(file, clock);
    const a = log.append({ event: 'service.restarted', result: 'ok', detail: { appVersion: '1' } });
    clock.advance(1000);
    const b = log.append({
      event: 'recovery_mode.entered',
      result: 'failed',
      detail: { reason: 'integrity' },
    });
    expect(a).toMatchObject({ seq: 1, prev_hash: '0'.repeat(64) });
    expect(b).toMatchObject({ seq: 2, prev_hash: a.hash, at_utc: '2026-12-10T01:00:01.000Z' });

    const again = new MachineAuditLog(file, clock);
    const c = again.append({ event: 'service.restarted', result: 'ok' });
    expect(c).toMatchObject({ seq: 3, prev_hash: b.hash });
    expect(verifyMachineAudit(file)).toEqual({ ok: true, entries: 3 });
    expect(readdirSync(dir)).toEqual(['machine-audit.log']); // one file, never rotated
    expect(lines(file).map((l) => (JSON.parse(l) as { event: string }).event)).toEqual([
      'service.restarted',
      'recovery_mode.entered',
      'service.restarted',
    ]);
  });

  it('detects an edited, removed or reordered entry at the right line', () => {
    const file = path.join(tempDir(), 'machine-audit.log');
    const log = new MachineAuditLog(file, fakeClock());
    for (let i = 0; i < 4; i++)
      log.append({ event: 'service.restarted', result: 'ok', detail: { i } });
    const original = lines(file);

    writeFileSync(
      file,
      original.map((l, i) => (i === 2 ? l.replace('"i":2', '"i":9') : l)).join('\n') + '\n',
    );
    expect(verifyMachineAudit(file)).toEqual({ ok: false, entries: 4, firstBadLine: 3 });

    writeFileSync(file, original.filter((_, i) => i !== 1).join('\n') + '\n');
    expect(verifyMachineAudit(file)).toMatchObject({ ok: false, firstBadLine: 2 });

    writeFileSync(file, [original[0], original[2], original[1], original[3]].join('\n') + '\n');
    expect(verifyMachineAudit(file)).toMatchObject({ ok: false, firstBadLine: 2 });
  });

  it('after a torn last line (power cut mid-write) the next entry starts on its own line', () => {
    const file = path.join(tempDir(), 'machine-audit.log');
    const clock = fakeClock();
    const first = new MachineAuditLog(file, clock).append({
      event: 'service.restarted',
      result: 'ok',
    });
    appendFileSync(file, '{"seq":2,"at_utc":"2026-12'); // the crash cut this write
    const next = new MachineAuditLog(file, clock).append({
      event: 'service.restarted',
      result: 'ok',
    });
    expect(next).toMatchObject({ seq: 2, prev_hash: first.hash });
    const all = readFileSync(file, 'utf8').split('\n');
    expect(JSON.parse(all[2] ?? '')).toMatchObject({ seq: 2, hash: next.hash });
    // The torn line stays as evidence and is reported; nothing is rewritten.
    expect(verifyMachineAudit(file)).toEqual({ ok: false, entries: 2, firstBadLine: 2 });
  });

  it('a missing file is an empty, valid log', () => {
    expect(verifyMachineAudit(path.join(tempDir(), 'none.log'))).toEqual({ ok: true, entries: 0 });
  });
});
