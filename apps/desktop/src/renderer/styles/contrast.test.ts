// S1/T070 (FR-060, WCAG 2.2 AA): contrast of the token pairs the screens use, computed from
// tokens.css itself. Text needs 4.5:1; a field's border, the only edge of the field, needs 3:1
// (1.4.11, review a11y-3); so does the focus ring.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(path.join(import.meta.dirname, 'tokens.css'), 'utf8');

function token(name: string): [number, number, number] {
  const m = new RegExp(`--color-${name}:\\s*oklch\\(([\\d.]+)%\\s+([\\d.]+)\\s+([\\d.]+)\\)`).exec(
    css,
  );
  if (!m) throw new Error(`no token ${name}`);
  return [Number(m[1]) / 100, Number(m[2]), Number(m[3])];
}

/** OKLCH → linear sRGB (Björn Ottosson's OKLab), clamped to the gamut, then WCAG luminance. */
function luminance([l, c, hDeg]: [number, number, number]): number {
  const h = (hDeg * Math.PI) / 180;
  const a = c * Math.cos(h);
  const b = c * Math.sin(h);
  const l_ = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m_ = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s_ = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const rgb = [
    4.0767416621 * l_ - 3.3077115913 * m_ + 0.2309699292 * s_,
    -1.2684380046 * l_ + 2.6097574011 * m_ - 0.3413193965 * s_,
    -0.0041960863 * l_ - 0.7034186147 * m_ + 1.707614701 * s_,
  ].map((v) => Math.min(1, Math.max(0, v)));
  return 0.2126 * rgb[0]! + 0.7152 * rgb[1]! + 0.0722 * rgb[2]!;
}

const ratio = (fg: string, bg: string) => {
  const [x, y] = [luminance(token(fg)), luminance(token(bg))].sort((p, q) => q - p);
  return (x! + 0.05) / (y! + 0.05);
};

describe('token contrast (WCAG 2.2 AA)', () => {
  it.each([
    ['ink', 'paper'],
    ['ink-2', 'paper'],
    ['muted', 'paper'],
    ['muted', 'paper-2'],
    ['danger-soft-ink', 'paper'],
    ['danger-soft-ink', 'danger-soft'],
    ['warning-soft-ink', 'warning-soft'],
    ['accent-soft-ink', 'accent-soft'],
    ['accent-ink', 'accent'],
    ['paper', 'ink'],
  ])('text %s on %s is at least 4.5:1', (fg, bg) => {
    expect(ratio(fg, bg)).toBeGreaterThanOrEqual(4.5);
  });

  it.each([
    ['field', 'paper'],
    ['field', 'paper-2'],
    ['focus', 'paper'],
    ['focus', 'paper-2'],
    ['danger', 'paper'],
  ])('edge %s on %s is at least 3:1', (fg, bg) => {
    expect(ratio(fg, bg)).toBeGreaterThanOrEqual(3);
  });
});
