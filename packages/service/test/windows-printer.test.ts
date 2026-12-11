// S2/T032: the Windows raw printer adapter up to the bytes and the outcome rules (spec FR-030, FR-032;
// research R-204). No real printer is used: the PowerShell process is a fake. Device tests are UD-08.
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { encodeCp437, escposBytes, outcomeOf, windowsPrinter } from '../src/index.ts';
import type { PrintRequest } from '../src/index.ts';

const REQUEST: PrintRequest = {
  jobId: 'j',
  saleId: 's',
  saleNo: 1,
  businessDate: '2026-12-10',
  copy: 'original',
  width: 32,
  lines: ['Sale 000001', 'Niño P15.00'],
};

/** A spawn that records its input and exits with `code` (or never, for a timeout). */
function fakeSpawn(code: number | null, options: { error?: boolean } = {}) {
  const calls: Array<{ cmd: string; args: string[]; env: Record<string, string>; stdin: string }> =
    [];
  const spawnImpl = ((cmd: string, args: string[], opts: { env: Record<string, string> }) => {
    const child = new EventEmitter() as EventEmitter & { stdin: PassThrough; kill: () => void };
    const stdin = new PassThrough();
    let input = '';
    stdin.on('data', (d: Buffer) => (input += d.toString()));
    stdin.on('end', () => {
      calls.push({ cmd, args, env: opts.env, stdin: input });
      if (options.error) child.emit('error', new Error('spawn failed'));
      else if (code !== null) child.emit('exit', code);
    });
    child.stdin = stdin;
    child.kill = () => child.emit('exit', null);
    return child;
  }) as unknown as Parameters<typeof windowsPrinter>[1] extends infer O
    ? O extends { spawnImpl?: infer S }
      ? S
      : never
    : never;
  return { spawnImpl, calls };
}

describe('the bytes', () => {
  it('ESC @, the text in code page 437 with CRLF-free newlines, feeds, then cut', () => {
    const bytes = escposBytes(['A', 'B']);
    expect([...bytes.subarray(0, 2)]).toEqual([0x1b, 0x40]);
    expect([...bytes.subarray(-4)]).toEqual([0x1d, 0x56, 0x42, 0x00]);
    expect(bytes.subarray(2, -4).toString('latin1')).toBe('A\nB\n\n\n\n');
  });

  it('ñ and Ñ map to CP437; other characters become "?"', () => {
    expect([...encodeCp437('ñÑ')]).toEqual([0xa4, 0xa5]);
    expect(encodeCp437('₱€').toString('latin1')).toBe('??');
  });
});

describe('the outcome (FR-030)', () => {
  it('exit 0 printed; 2 failed (refused before data); anything else or a timeout unknown', () => {
    expect(outcomeOf(0, false)).toEqual({ state: 'printed' });
    expect(outcomeOf(2, false)).toEqual({ state: 'failed', error: 'PRINTER_REFUSED' });
    expect(outcomeOf(3, false).state).toBe('unknown');
    expect(outcomeOf(null, false).state).toBe('unknown');
    expect(outcomeOf(0, true)).toEqual({ state: 'unknown', error: 'TIMEOUT' });
  });

  it('runs PowerShell with the printer name in the environment and the bytes on stdin', async () => {
    const { spawnImpl, calls } = fakeSpawn(0);
    const out = await windowsPrinter('POS-58 Test', { spawnImpl }).print(REQUEST);
    expect(out).toEqual({ state: 'printed' });
    expect(calls[0]!.cmd).toBe('powershell.exe');
    expect(calls[0]!.args).toContain('-EncodedCommand');
    expect(calls[0]!.env['TPOS_PRINTER']).toBe('POS-58 Test');
    expect(Buffer.from(calls[0]!.stdin, 'base64')).toEqual(escposBytes(REQUEST.lines));
  });

  it('a printer that never answers is unknown; a process that cannot start is failed', async () => {
    const hang = fakeSpawn(null);
    expect(
      await windowsPrinter('X', { spawnImpl: hang.spawnImpl, timeoutMs: 20 }).print(REQUEST),
    ).toEqual({
      state: 'unknown',
      error: 'TIMEOUT',
    });
    const broken = fakeSpawn(0, { error: true });
    expect(await windowsPrinter('X', { spawnImpl: broken.spawnImpl }).print(REQUEST)).toEqual({
      state: 'failed',
      error: 'SPAWN_FAILED',
    });
  });
});
