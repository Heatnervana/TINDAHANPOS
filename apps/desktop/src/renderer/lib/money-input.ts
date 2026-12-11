// S2/T014: peso and quantity fields. What the person types is parsed with the domain rules into
// integer centavos or milli-units (ADR-0002); an error says what to type instead.
import { formatPeso, isWhole, parsePeso, parseQuantity } from '@tindahanpos/domain';

export type Parsed = { ok: true; value: number } | { ok: false; message: string };

export function pesoInput(
  text: string,
  options: { min?: number; max?: number; label?: string } = {},
): Parsed {
  const { min = 0, max = 100_000_000, label = 'the amount' } = options;
  if (text.trim() === '') return { ok: false, message: `Enter ${label}.` };
  const value = parsePeso(text);
  if (value === null) return { ok: false, message: `Type ${label} in pesos, like 150 or 150.50.` };
  if (value < min || value > max)
    return {
      ok: false,
      message: `${label[0]!.toUpperCase()}${label.slice(1)} must be from ${formatPeso(min)} to ${formatPeso(max)}.`,
    };
  return { ok: true, value };
}

/** Pieces and packs are whole numbers; kilograms have up to 3 decimals (FR-003, FR-003a). */
export function quantityInput(text: string, unit: 'piece' | 'pack' | 'kg'): Parsed {
  const value = parseQuantity(text);
  if (value === null || value < 1)
    return {
      ok: false,
      message: unit === 'kg' ? 'Type the weight in kg, like 0.75.' : 'Type a whole number, like 3.',
    };
  if (unit !== 'kg' && !isWhole(value))
    return { ok: false, message: 'Pieces and packs are whole numbers.' };
  if (value > 100_000_000) return { ok: false, message: 'At most 100,000.' };
  return { ok: true, value };
}
