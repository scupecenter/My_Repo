import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useLoadingPolish } from '@/lib/loadingPolish';
import { motionReduced } from '@/lib/motion';

/**
 * 0.15.1940 (UX-14): one shared count-up for the KPI and dashboard totals. The number animates from zero to its
 * value (about 600 ms, ease-out) ONCE, on the first load; a refresh or revisit keeps the old figure and swaps it
 * quietly (stale-while-revalidate), with no count-up again. The loading polish switch (Settings > Screens > Interface)
 * or the reduced-motion choice (OS or Settings > Screens > Motion) renders the final number at once.
 */
export function useCountUp(value: number | null | undefined): number | null | undefined {
  const { countUp: enabled, countUpMs } = useLoadingPolish();
  const [shown, setShown] = useState<number | null | undefined>(value);
  const last = useRef<number | null | undefined>(value);
  useEffect(() => {
    const from = last.current;
    last.current = value;
    /* eslint-disable react-hooks/set-state-in-effect -- a refreshed or cleared figure swaps in quietly (stale-while-revalidate), never animating again; only the first-load count-up below animates, from a rAF callback */
    if (value === null || value === undefined || !Number.isFinite(value)) {
      setShown(value);
      return;
    }
    // UX-14: the count-up runs once, on the FIRST load (nothing -> value). A refresh or revisit keeps the old
    // figure and swaps it quietly - no count-up again - so a changed value after the first load just appears.
    const firstLoad = from === null || from === undefined || !Number.isFinite(from);
    if (!enabled || motionReduced() || !firstLoad) {
      setShown(value);
      return;
    }
    /* eslint-enable react-hooks/set-state-in-effect */
    const start = 0;
    let raf = 0;
    const t0 = performance.now();
    const tick = (now: number) => {
      const k = Math.min(1, (now - t0) / countUpMs);
      const eased = 1 - Math.pow(1 - k, 3);
      setShown(start + (value - start) * eased);
      if (k < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value, enabled, countUpMs]);
  return shown;
}

/** The count-up number, formatted by the caller (currency, percent, digits). */
export function CountUp({
  value,
  format = (n) => String(Math.round(n)),
  ...rest
}: {
  value: number | null | undefined;
  format?: (n: number) => string;
} & Omit<React.HTMLAttributes<HTMLSpanElement>, 'children'>): ReactNode {
  const shown = useCountUp(value);
  return <span {...rest}>{shown === null || shown === undefined || !Number.isFinite(shown) ? '–' : format(shown)}</span>;
}
