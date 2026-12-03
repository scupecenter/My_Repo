import { useEffect, useState, type UIEvent } from 'react';
import { flushSync } from 'react-dom';

/**
 * Fixed-height windowing: renders rows [start, end) inside a `total`-px tall scroller. No dependency needed for one row height.
 * While the browser prints (beforeprint .. afterprint) every loaded row is rendered, so a printed list is the whole list and not the one screen that was on view.
 */
export function useVirtual(count: number, rowH: number, viewport: number, overscan = 6) {
  const [top, setTop] = useState(0);
  const [printing, setPrinting] = useState(false);
  useEffect(() => {
    const on = () => flushSync(() => setPrinting(true));
    const off = () => setPrinting(false);
    window.addEventListener('beforeprint', on);
    window.addEventListener('afterprint', off);
    return () => { window.removeEventListener('beforeprint', on); window.removeEventListener('afterprint', off); };
  }, []);
  const start = printing ? 0 : Math.max(0, Math.floor(top / rowH) - overscan);
  const end = printing ? count : Math.min(count, Math.ceil((top + viewport) / rowH) + overscan);
  return { start, end, total: count * rowH, printing, onScroll: (e: UIEvent<HTMLElement>) => setTop(e.currentTarget.scrollTop) };
}
