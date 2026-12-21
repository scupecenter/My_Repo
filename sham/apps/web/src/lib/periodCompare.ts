/** Period compare for the Dashboard (N-066): the same view read again for an earlier reference date, shown as a change beside the numbers. */
export const COMPARE_MODES = ['week', 'month'] as const;
export type CompareMode = (typeof COMPARE_MODES)[number];
export const parseCompare = (v: string | null | undefined): CompareMode | '' => (v === 'week' || v === 'month' ? v : '');

const iso = (d: Date) => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;

/** The earlier reference date: 7 days back for `week`, the same day one month back for `month` (a shorter month is clamped to its last day). */
export function compareRefDate(ref: string, mode: CompareMode): string {
  const [y, m, d] = ref.split('-').map(Number);
  if (mode === 'week') return iso(new Date(Date.UTC(y, m - 1, d - 7)));
  const last = new Date(Date.UTC(y, m - 1, 0)).getUTCDate();
  return iso(new Date(Date.UTC(m === 1 ? y - 1 : y, m === 1 ? 11 : m - 2, Math.min(d, last))));
}

/** Change of a number against the earlier one; null when either is missing. */
export const changeOf = (cur: number | null | undefined, prev: number | null | undefined): number | null =>
  cur == null || prev == null ? null : Math.round((cur - prev) * 10) / 10;
