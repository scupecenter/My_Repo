import { useEffect, useRef } from 'react';
import { api } from '@/api/client';
import type { CountedPage } from '@/api/types';
import { useViewSubscriptionOps, useViewSubscriptions } from '@/api/views';
import { targetOf } from '@/pages/dashboardPins';

/**
 * FR-11: posts the digest of each due view subscription. The count of a view comes from the screen's own list endpoint called as the signed-in
 * person (the same counter as the pinned views card), so a digest never counts a row the person may not see. The database decides what is due and
 * writes the in-app notification. Renders nothing.
 */
export function ViewDigestRunner() {
  const subs = useViewSubscriptions();
  const { postDigest } = useViewSubscriptionOps();
  const busy = useRef(false);
  const due = (subs.data ?? []).filter((s) => s.due && targetOf(s).endpoint !== null);
  const key = due.map((s) => s.view_id).join(',');
  useEffect(() => {
    if (!key || busy.current) return;
    busy.current = true;
    void (async () => {
      const items: { view_id: string; count: number }[] = [];
      for (const s of due) {
        try {
          const r = await api.get<CountedPage<unknown>>(targetOf(s).endpoint!, { query: { ...(s.filters as Record<string, unknown>), limit: 1 } });
          const n = r.counts?.filtered;
          if (typeof n === 'number') items.push({ view_id: s.view_id, count: n });
        } catch { /* a screen that cannot be counted now is tried again at the next load */ }
      }
      if (items.length > 0) await postDigest.mutateAsync(items).catch((err: unknown) => { console.warn('[p1] ViewDigestRunner.tsx operation failed:', err instanceof Error ? err.name : 'unknown'); return undefined; });
      busy.current = false;
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return null;
}
