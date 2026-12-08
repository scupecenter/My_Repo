import { useState, type UIEvent } from 'react';

/** Fixed-height windowing: renders rows [start, end) inside a `total`-px tall scroller. No dependency needed for one row height. */
export function useVirtual(count: number, rowH: number, viewport: number, overscan = 6) {
  const [top, setTop] = useState(0);
  const start = Math.max(0, Math.floor(top / rowH) - overscan);
  const end = Math.min(count, Math.ceil((top + viewport) / rowH) + overscan);
  return { start, end, total: count * rowH, onScroll: (e: UIEvent<HTMLElement>) => setTop(e.currentTarget.scrollTop) };
}

/** N-022: the same windowing for a plain table. Below `from` rows nothing changes (every row renders, no scroll handler); above it only the rows near the viewport render and two spacer rows keep the scroll height. */
export function useVirtualRows(count: number, rowH = 40, from = 150, viewport = 720) {
  const v = useVirtual(count, rowH, viewport);
  const on = count > from;
  const ariaRows = (header = 1) => ({ 'aria-rowcount': count + header });
  const ariaRow = (idx: number, header = 1) => ({ 'aria-rowindex': idx + 1 + header });
  return { on, ariaRows, ariaRow, start: on ? v.start : 0, end: on ? v.end : count, padTop: on ? v.start * rowH : 0, padBottom: on ? Math.max(0, count - v.end) * rowH : 0, rowH, onScroll: on ? v.onScroll : undefined };
}
