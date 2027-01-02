import { useEffect, useState } from 'react';
import { discardDraft, getDraft, saveDraft } from '@/api/views';

/**
 * Site Hub frozen columns (agreed item AGR-FROZEN-COLS-SITEHUB): the # and Site ID columns stay frozen; each person can add up to three more
 * Master columns after them, in the order picked. The choice is the same in every scope (Master, CW, TE ...): a picked column that the scope
 * does not show is skipped, and comes back with the scope that has it. A personal choice, kept in the person's own draft store
 * (GET/PUT /me/drafts/form.viewpref.frozen-cols-sitehub), like the open-record choice: no new table, no new endpoint, it follows the person to
 * any device and needs no admin right. Saving an empty list discards the stored row.
 */
export const FROZEN_EXTRA_MAX = 3;
/** the Master ords that are frozen already (# and Site ID) and so cannot be picked */
export const FROZEN_BASE_ORDS = [1, 2];

const KEY = 'form.viewpref.frozen-cols-sitehub';
const TOUCH_AFTER_MS = 7 * 86_400_000;
const EMPTY: number[] = [];

/** Keep whole, distinct, positive ords that are not frozen already; at most FROZEN_EXTRA_MAX, in order. */
export function cleanFrozenOrds(raw: unknown): number[] {
  if (!Array.isArray(raw)) return EMPTY;
  const out: number[] = [];
  for (const x of raw) if (Number.isInteger(x) && (x as number) > 0 && !FROZEN_BASE_ORDS.includes(x as number) && !out.includes(x as number)) out.push(x as number);
  return out.slice(0, FROZEN_EXTRA_MAX);
}

let cache: number[] | null = null;
const listeners = new Set<(o: number[]) => void>();
const announce = (o: number[]) => { cache = o; listeners.forEach((f) => f(o)); };

async function pull(): Promise<number[]> {
  const d = await getDraft(KEY).catch((err: unknown) => { console.warn('[p1] frozenColsPref.ts operation failed:', err instanceof Error ? err.name : 'unknown'); return null; });
  const ords = cleanFrozenOrds(d?.payload?.ords);
  if (d && Date.now() - Date.parse(d.saved_at) > TOUCH_AFTER_MS) void saveDraft(KEY, { ords }, d.version).catch((err: unknown) => { console.warn('[p1] frozenColsPref.ts operation failed:', err instanceof Error ? err.name : 'unknown'); return undefined; });
  return ords;
}

/** The person's extra frozen Master ords and a setter. No extra column is frozen until the store has answered (and when it cannot be read). */
export function useFrozenExtra(): [number[], (o: number[]) => void] {
  const [ords, setOrds] = useState<number[]>(cache ?? EMPTY);
  useEffect(() => {
    let live = true;
    const hear = (o: number[]) => { if (live) setOrds(o); };
    listeners.add(hear);
    void pull().then(announce);
    return () => { live = false; listeners.delete(hear); };
  }, []);
  const set = (next: number[]) => {
    const o = cleanFrozenOrds(next);
    announce(o);
    if (!o.length) void discardDraft(KEY).catch((err: unknown) => { console.warn('[p1] frozenColsPref.ts operation failed:', err instanceof Error ? err.name : 'unknown'); return undefined; });
    else void getDraft(KEY).then((cur) => saveDraft(KEY, { ords: o }, cur ? cur.version : null)).catch((err: unknown) => { console.warn('[p1] frozenColsPref.ts operation failed:', err instanceof Error ? err.name : 'unknown'); return undefined; });
  };
  return [ords, set];
}
