// T050, T050a: what the startup screens and the disk banner say (AC-602–AC-604, AC-606).
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { AppStatus, StartProblem } from '../../lib/pos.ts';
import { DiskBanner } from './DiskBanner.tsx';
import { Starting } from './Starting.tsx';
import { StoreProblem } from './StoreProblem.tsx';

const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();

function problem(mode: 'recovery' | 'refused' | 'upgradeFailed', p: StartProblem, version = 1) {
  const status: AppStatus = {
    mode,
    appVersion: '0.2.0',
    schemaVersion: version,
    diskState: 'ok',
    problem: p,
  };
  return text(renderToStaticMarkup(createElement(StoreProblem, { status, mode })));
}

describe('disk banner (AC-606)', () => {
  it('shows nothing when there is room, a warning when low, and says saving stopped when critical', () => {
    expect(renderToStaticMarkup(createElement(DiskBanner, { state: 'ok' }))).toBe('');
    const warning = renderToStaticMarkup(createElement(DiskBanner, { state: 'warning' }));
    expect(warning).toContain('role="alert"');
    expect(text(warning)).toBe('The disk is getting full. Free some space on this PC soon.');
    expect(text(renderToStaticMarkup(createElement(DiskBanner, { state: 'critical' })))).toContain(
      'Saving is stopped until you free some space',
    );
  });
});

describe('store problem screens (T050)', () => {
  it('every screen where it is true says nothing was changed', () => {
    for (const [mode, reason] of [
      ['recovery', 'busy'],
      ['recovery', 'storeMismatch'],
      ['recovery', 'unreadable'],
      ['recovery', 'integrity'],
      ['refused', 'newerSchema'],
      ['upgradeFailed', 'migration'],
      ['upgradeFailed', 'diskSpace'],
    ] as const) {
      expect(problem(mode, { reason })).toContain(
        'TindahanPOS did not change or delete anything in your store.',
      );
    }
  });

  it('a failed upgrade names the version kept and the safety copy', () => {
    const shown = problem('upgradeFailed', {
      reason: 'migration',
      storeFile: 'C:\\ProgramData\\TindahanPOS\\stores\\s\\store.db',
      snapshotPath: 'C:\\ProgramData\\TindahanPOS\\stores\\s\\snapshots\\pre-migration-1-2-x.db',
      fromVersion: 1,
      toVersion: 2,
    });
    expect(shown).toContain('The update could not be finished');
    expect(shown).toContain('still at version 1, exactly as it was');
    expect(shown).toContain('pre-migration-1-2-x.db');
  });

  it('not enough room for the safety copy says how much to free, rounded up to whole MB', () => {
    expect(
      problem('upgradeFailed', { reason: 'diskSpace', freeBytesNeeded: 5 * 1024 * 1024 + 1 }),
    ).toContain('Free up at least 6 MB');
  });

  it('a newer store asks for the newer app', () => {
    const shown = problem('refused', { reason: 'newerSchema', fromVersion: 99 }, 99);
    expect(shown).toContain('newer version of TindahanPOS (data version 99)');
    expect(shown).toContain('This version (0.2.0) cannot open it safely');
  });

  it('damage tells the owner not to touch the file', () => {
    expect(problem('recovery', { reason: 'integrity' })).toContain(
      'Do not delete, move or replace the store file.',
    );
  });

  it('review 4: a busy store says another program is using it, not that it is damaged', () => {
    const shown = problem('recovery', { reason: 'busy' });
    expect(shown).toContain('Another program is using the store file');
    expect(shown).not.toContain('damaged');
    expect(shown).not.toContain('restore');
  });

  it('review 7: a start failure after an upgrade does not claim nothing changed, and names the copy', () => {
    const shown = problem(
      'recovery',
      {
        reason: 'startFailed',
        fromVersion: 1,
        toVersion: 2,
        snapshotPath: 'C:\\ProgramData\\TindahanPOS\\stores\\s\\snapshots\\pre-migration-1-2-x.db',
      },
      2,
    );
    expect(shown).not.toContain('did not change or delete anything');
    expect(shown).toContain('The update to data version 2 finished');
    expect(shown).toContain('pre-migration-1-2-x.db');
  });

  it('a full disk tells the owner to free space', () => {
    const shown = problem('recovery', { reason: 'diskFull' });
    expect(shown).toContain('The disk is full');
    expect(shown).toContain('Free some space');
  });

  it('a start failure without an upgrade makes no claim about the data', () => {
    expect(problem('recovery', { reason: 'startFailed' })).not.toContain(
      'did not change or delete anything',
    );
  });
});

describe('starting screen (review 3)', () => {
  it('says the store is opening and not to turn the PC off', () => {
    const shown = text(renderToStaticMarkup(createElement(Starting)));
    expect(shown).toContain('Opening the store');
    expect(shown).toContain('Do not turn off the PC');
  });
});
