import { fmtNum } from './dashFormat';

/**
 * The cell text of a numeric register value in the one dashboard number format (0.15.1376, DB-P12): grouping and the
 * chosen digits. XL-6 e4: a computed column is the number it stores, so it formats like one. Not a number column (or
 * no usable number) -> null, and the caller falls back to the readable value.
 */
export function numCellText(type: string, v: unknown): string | null {
  if (typeof v !== 'number' || !Number.isFinite(v)) return null;
  if (type === 'number' || type === 'computed') return fmtNum(v);
  if (type === 'percentage') return `${Math.max(0, Math.min(100, v))}%`;
  return null;
}
