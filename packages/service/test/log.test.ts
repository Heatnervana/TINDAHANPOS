// T025: JSON-lines log with a redaction allow-list and 14-day retention (research R-13).
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { Logger } from '../src/index.ts';
import { tempDir } from './helpers.ts';

describe('Logger', () => {
  it('writes one JSON object per line into a daily file named by Manila date', () => {
    const dir = tempDir();
    const log = new Logger({ dir, nowMs: () => Date.parse('2026-12-10T17:30:00.000Z') });
    log.info('command', { opId: 'op-1', type: 'auth.lock', ms: 3 });
    const files = readdirSync(dir);
    expect(files).toEqual(['app-2026-12-11.log']);
    const line = JSON.parse(readFileSync(path.join(dir, files[0] ?? ''), 'utf8').trim());
    expect(line).toMatchObject({
      level: 'info',
      msg: 'command',
      opId: 'op-1',
      type: 'auth.lock',
      ms: 3,
    });
    expect(line.t).toBe('2026-12-10T17:30:00.000Z');
  });

  it('logs only allow-listed fields; everything else is redacted by name', () => {
    const dir = tempDir();
    const log = new Logger({ dir, nowMs: () => 0 });
    log.warn('signin', {
      opId: 'op',
      password: 'hunter22',
      secret: '1234',
      payload: { pin: '1' },
      recoveryCode: 'X',
    });
    const text = readFileSync(path.join(dir, readdirSync(dir)[0] ?? ''), 'utf8');
    expect(text).not.toMatch(/hunter22|1234|"pin"|recoveryCode":"X/);
    expect(JSON.parse(text)).toMatchObject({
      opId: 'op',
      redacted: ['password', 'payload', 'recoveryCode', 'secret'],
    });
  });

  it('deletes log files older than 14 days and leaves other files alone', () => {
    const dir = tempDir();
    for (const name of [
      'app-2026-11-20.log',
      'app-2026-11-27.log',
      'app-2026-11-26.log',
      'notes.txt',
    ]) {
      writeFileSync(path.join(dir, name), '');
    }
    new Logger({ dir, nowMs: () => Date.parse('2026-12-10T04:00:00.000Z') }).info('start', {});
    expect(readdirSync(dir).sort()).toEqual([
      'app-2026-11-27.log',
      'app-2026-12-10.log',
      'notes.txt',
    ]);
  });
});

describe('Logger retention and resilience (review fixes)', () => {
  it('prunes again when the Manila date changes while the process keeps running', () => {
    const dir = tempDir();
    let now = Date.parse('2026-12-01T04:00:00.000Z');
    const log = new Logger({ dir, nowMs: () => now });
    log.info('day one', {});
    expect(readdirSync(dir)).toEqual(['app-2026-12-01.log']);
    now = Date.parse('2026-12-20T04:00:00.000Z'); // 19 days later, same process
    log.info('day twenty', {});
    expect(readdirSync(dir)).toEqual(['app-2026-12-20.log']);
  });

  it('never throws when the log folder cannot be created or read', () => {
    const blocker = path.join(tempDir(), 'not-a-folder');
    writeFileSync(blocker, 'file in the way');
    const log = new Logger({ dir: path.join(blocker, 'logs'), nowMs: () => 0 });
    expect(() => log.error('still works', { opId: 'x' })).not.toThrow();
  });
});
