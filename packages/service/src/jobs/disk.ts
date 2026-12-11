// Disk margins (task T024; research R-9, FR-043, AC-606).
//   warning  : free < max(500 MB, 3 × DB)
//   critical : free < max(100 MB, 1.2 × DB) → writes are refused before BEGIN with DISK_CRITICAL
//   snapshot : a migration snapshot needs free ≥ 2.2 × DB
// The free-space reading is cached for at most 10 s, so a write never waits on the file system.
import { statfsSync, statSync } from 'node:fs';
import type { DiskGuard } from '../bus.ts';
import { Rejection } from '../rejection.ts';

const MB = 1024 * 1024;
const CACHE_MS = 10_000;

export type DiskState = 'ok' | 'warning' | 'critical';

export interface DiskProbe {
  freeBytes: () => number;
  dbBytes: () => number;
  nowMs: () => number;
}

export class DiskMonitor implements DiskGuard {
  private readonly probe: DiskProbe;
  private cached: { at: number; free: number } | null = null;

  constructor(probe: DiskProbe) {
    this.probe = probe;
  }

  freeBytes(): number {
    const now = this.probe.nowMs();
    if (!this.cached || now - this.cached.at > CACHE_MS || now < this.cached.at) {
      this.cached = { at: now, free: this.probe.freeBytes() };
    }
    return this.cached.free;
  }

  state(): DiskState {
    const free = this.freeBytes();
    const db = this.probe.dbBytes();
    // Integer arithmetic: 1.2 × DB = DB × 12 / 10.
    if (free < Math.max(100 * MB, Math.ceil((db * 12) / 10))) return 'critical';
    if (free < Math.max(500 * MB, db * 3)) return 'warning';
    return 'ok';
  }

  assertWritable(): void {
    if (this.state() === 'critical') {
      throw new Rejection(
        'DISK_CRITICAL',
        'The disk is almost full. Free some space, then try again.',
        { retryable: true },
      );
    }
  }

  /** Bytes still needed before a pre-migration snapshot may start (0 = enough). */
  snapshotShortfallBytes(): number {
    const needed = Math.ceil((this.probe.dbBytes() * 22) / 10);
    return Math.max(0, needed - this.freeBytes());
  }
}

/** A monitor over the real file system: free space of `dataDir`, size of the DB and its WAL. */
export function fileSystemDiskMonitor(
  dataDir: string,
  dbFile: string | null,
  nowMs: () => number = Date.now,
  freeBytes?: () => number,
): DiskMonitor {
  const size = (f: string) => {
    try {
      return statSync(f).size;
    } catch {
      return 0;
    }
  };
  return new DiskMonitor({
    nowMs,
    freeBytes:
      freeBytes ??
      (() => {
        const s = statfsSync(dataDir);
        return s.bavail * s.bsize;
      }),
    dbBytes: () => (dbFile ? size(dbFile) + size(`${dbFile}-wal`) : 0),
  });
}
