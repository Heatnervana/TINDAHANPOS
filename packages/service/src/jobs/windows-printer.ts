// S2/T032: a Windows printer by name, raw ESC/POS text through the Windows print spooler (spec
// FR-032; research R-204). PowerShell P/Invokes winspool.drv: OpenPrinter, StartDocPrinter (RAW),
// WritePrinter. Exit 2 = the printer or spooler refused before any data (failed, can be retried);
// any other error, or no answer in time, = unknown (the printer may have printed). Real device
// qualification is S4 (UD-08): this path is tested here only up to the bytes and the outcome rules.
import { spawn } from 'node:child_process';
import type { PrinterAdapter, PrintOutcome } from './print.ts';

const CP437: Readonly<Record<string, number>> = {
  ñ: 0xa4,
  Ñ: 0xa5,
  á: 0xa0,
  é: 0x82,
  í: 0xa1,
  ó: 0xa2,
  ú: 0xa3,
  ü: 0x81,
  É: 0x90,
};

/** Text in code page 437 (the default of most ESC/POS printers); other characters become "?". */
export function encodeCp437(text: string): Buffer {
  const out: number[] = [];
  for (const ch of text) {
    const c = ch.codePointAt(0)!;
    if (c === 0x0a || (c >= 0x20 && c <= 0x7e)) out.push(c);
    else out.push(CP437[ch] ?? 0x3f);
  }
  return Buffer.from(out);
}

/** ESC @ (reset), the lines, a few feeds, GS V 66 0 (feed and cut). */
export function escposBytes(lines: readonly string[]): Buffer {
  return Buffer.concat([
    Buffer.from([0x1b, 0x40]),
    encodeCp437(`${lines.join('\n')}\n\n\n\n`),
    Buffer.from([0x1d, 0x56, 0x42, 0x00]),
  ]);
}

/** The print outcome from the script's exit (FR-030 states). */
export function outcomeOf(exitCode: number | null, timedOut: boolean): PrintOutcome {
  if (timedOut) return { state: 'unknown', error: 'TIMEOUT' };
  if (exitCode === 0) return { state: 'printed' };
  if (exitCode === 2) return { state: 'failed', error: 'PRINTER_REFUSED' };
  return { state: 'unknown', error: `PRINT_ERROR_${exitCode ?? 'SIGNAL'}` };
}

const SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
$bytes = [Convert]::FromBase64String([Console]::In.ReadToEnd())
Add-Type -TypeDefinition @"
using System; using System.Runtime.InteropServices;
public static class TposRaw {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public class DOCINFO { public string pDocName; public string pOutputFile; public string pDataType; }
  [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)]
  public static extern bool OpenPrinter(string name, out IntPtr h, IntPtr d);
  [DllImport("winspool.drv", SetLastError = true)] public static extern bool ClosePrinter(IntPtr h);
  [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)]
  public static extern int StartDocPrinter(IntPtr h, int level, [In] DOCINFO di);
  [DllImport("winspool.drv", SetLastError = true)] public static extern bool EndDocPrinter(IntPtr h);
  [DllImport("winspool.drv", SetLastError = true)] public static extern bool StartPagePrinter(IntPtr h);
  [DllImport("winspool.drv", SetLastError = true)] public static extern bool EndPagePrinter(IntPtr h);
  [DllImport("winspool.drv", SetLastError = true)]
  public static extern bool WritePrinter(IntPtr h, byte[] b, int n, out int written);
}
"@
$h = [IntPtr]::Zero
if (-not [TposRaw]::OpenPrinter($env:TPOS_PRINTER, [ref]$h, [IntPtr]::Zero)) { exit 2 }
$di = New-Object TposRaw+DOCINFO
$di.pDocName = 'TindahanPOS receipt'
$di.pDataType = 'RAW'
if ([TposRaw]::StartDocPrinter($h, 1, $di) -eq 0) { [TposRaw]::ClosePrinter($h) | Out-Null; exit 2 }
$code = 0
try {
  [TposRaw]::StartPagePrinter($h) | Out-Null
  $written = 0
  if (-not [TposRaw]::WritePrinter($h, $bytes, $bytes.Length, [ref]$written) -or $written -ne $bytes.Length) { $code = 3 }
  [TposRaw]::EndPagePrinter($h) | Out-Null
  if (-not [TposRaw]::EndDocPrinter($h)) { $code = 4 }
} catch { $code = 5 } finally { [TposRaw]::ClosePrinter($h) | Out-Null }
exit $code
`;

export type Spawner = typeof spawn;

export function windowsPrinter(
  printerName: string,
  options: { timeoutMs?: number; spawnImpl?: Spawner } = {},
): PrinterAdapter {
  const run = options.spawnImpl ?? spawn;
  const timeoutMs = options.timeoutMs ?? 20_000;
  const encoded = Buffer.from(SCRIPT, 'utf16le').toString('base64');
  return {
    print(request) {
      return new Promise<PrintOutcome>((resolve) => {
        let timedOut = false;
        let settled = false;
        const done = (o: PrintOutcome) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve(o);
        };
        let child: ReturnType<Spawner>;
        try {
          child = run(
            'powershell.exe',
            [
              '-NoProfile',
              '-NonInteractive',
              '-ExecutionPolicy',
              'Bypass',
              '-EncodedCommand',
              encoded,
            ],
            {
              windowsHide: true,
              stdio: ['pipe', 'ignore', 'ignore'],
              env: { ...process.env, TPOS_PRINTER: printerName },
            },
          );
        } catch {
          // PowerShell did not start: nothing was sent.
          resolve({ state: 'failed', error: 'SPAWN_FAILED' });
          return;
        }
        const timer = setTimeout(() => {
          timedOut = true;
          child.kill();
          done(outcomeOf(null, true));
        }, timeoutMs);
        child.on('error', () => done({ state: 'failed', error: 'SPAWN_FAILED' }));
        child.on('exit', (code) => done(outcomeOf(code, timedOut)));
        child.stdin?.end(escposBytes(request.lines).toString('base64'));
      });
    },
  };
}
