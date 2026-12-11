// T063: the backup result shows the file size in the units Windows uses.
import { describe, expect, it } from 'vitest';
import { sizeText } from './SettingsScreen.tsx';

describe('sizeText', () => {
  it('uses bytes, then KB, MB and GB with one decimal', () => {
    expect(sizeText(900)).toBe('900 bytes');
    expect(sizeText(1536)).toBe('1.5 KB');
    expect(sizeText(12_345_678)).toBe('11.8 MB');
    expect(sizeText(3 * 1024 ** 3)).toBe('3.0 GB');
  });
});
