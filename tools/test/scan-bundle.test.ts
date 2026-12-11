// T067: the scanner finds each kind of leak it is meant to find, and passes clean text.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { scanBundle } from '../scan-bundle.ts';

const rules = (text: string, secrets: string[] = []) =>
  scanBundle(text, secrets).map((f) => f.rule);

describe('scanBundle (AC-801)', () => {
  it('passes a clean bundle: versions, UUIDs, audit hashes, log lines', () => {
    const clean = JSON.stringify({
      summary: {
        appVersion: '0.1.0',
        buildId: '0.1.0+dev.abc1234',
        storeId: '0190f3c2-0000-7000-8000-000000000001',
      },
      logs: { 'app-2026-12-11.log': '{"level":"info","msg":"mode","mode":"ready"}\n' },
      machineAudit: `{"seq":1,"hash":"${'a'.repeat(64)}"}`,
      dataLocation: 'C:\\ProgramData\\TindahanPOS',
      path: 'C:\\Users\\Public\\x',
    });
    expect(rules(clean)).toEqual([]);
  });

  it('finds given secrets, secret hashes, recovery codes, secret fields and profile paths', () => {
    expect(rules('… owner-pass-1 …', ['owner-pass-1'])).toEqual(['known-secret']);
    expect(rules('scrypt$15$8$1$c2FsdA==$a2V5')).toEqual(['secret-hash']);
    expect(rules('code 7K3QD-9XW2M-ABCDE-0F1GH here')).toEqual(['recovery-code']);
    expect(rules('7K3QD9XW2MABCDE0F1GH')).toEqual(['recovery-code-compact']);
    expect(rules('{"password": "hunter22"}')).toEqual(['secret-field']);
    expect(rules('{"token":"abc"}')).toEqual(['secret-field']);
    expect(rules('at C:\\\\Users\\\\maria\\\\AppData')).toEqual(['profile-path']);
    expect(rules('at C:/Users/maria/AppData')).toEqual(['profile-path']);
    expect(rules('at %USERPROFILE%\\AppData')).toEqual([]);
  });

  it('finds them inside a log line stored as a JSON string, escaped twice (review F2)', () => {
    const line = JSON.stringify({
      msg: 'x',
      token: 'abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG',
      stack: 'at C:\\Users\\Juan Dela Cruz\\AppData\\y.js',
      note: 'pa"ss\\word-1',
    });
    const bundle = JSON.stringify({ logs: { 'app.log': line } });
    expect(rules(bundle, ['pa"ss\\word-1']).sort()).toEqual(
      ['known-secret', 'profile-path', 'secret-field'].sort(),
    );
    // A Public or Default profile, or one already redacted, is not a finding.
    expect(rules(JSON.stringify({ l: JSON.stringify({ p: 'C:\\Users\\Public\\x' }) }))).toEqual([]);
    expect(rules(JSON.stringify({ l: JSON.stringify({ p: 'C:\\Users\\Default' }) }))).toEqual([]);
    expect(rules('{"password":""}')).toEqual([]);
  });

  it('the command line works from a folder with a space and exits 1 on a finding (review F3)', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'scan bundle '));
    try {
      const bad = path.join(dir, 'bad.json');
      writeFileSync(bad, '{"x":"scrypt$15$8$1$abc$def"}');
      const good = path.join(dir, 'good.json');
      writeFileSync(good, '{"x":"ok"}');
      const script = path.resolve(import.meta.dirname, '..', 'scan-bundle.ts');
      expect(script).toContain(' '); // the checkout is in "POS SYSTEM"
      const run = (file: string) =>
        spawnSync(process.execPath, [script, file], { encoding: 'utf8' });
      const found = run(bad);
      expect(found.status).toBe(1);
      expect(found.stdout).toContain('secret-hash');
      const clean = run(good);
      expect(clean.status).toBe(0);
      expect(clean.stdout).toContain('clean');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('reports where, never the value', () => {
    const [f] = scanBundle('xx secret-value-9 yy', ['secret-value-9']);
    expect(f).toEqual({ rule: 'known-secret', at: 3 });
  });
});
