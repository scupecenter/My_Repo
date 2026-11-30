import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

/**
 * DB-P6: a dashboard card below the first screen mounts when it comes near the viewport, so its own data requests start then and not before.
 * Until then a skeleton of the same rough height holds the place. Once shown it stays mounted. Without IntersectionObserver, in print and in
 * TV mode every card mounts at once. A card the tab layout hides is never rendered, so it never asks for data.
 */
export function LazyBlock({ children, eager = false, minHeight = 160, testid }: { children: ReactNode; eager?: boolean; minHeight?: number; testid?: string }) {
  const { t } = useTranslation();
  const ref = useRef<HTMLDivElement>(null);
  const supported = typeof IntersectionObserver !== 'undefined';
  const [shown, setShown] = useState(eager || !supported);
  useEffect(() => {
    if (shown) return;
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) { setShown(true); io.disconnect(); } }, { rootMargin: '400px 0px' });
    io.observe(el);
    const onPrint = () => setShown(true);
    window.addEventListener('beforeprint', onPrint);
    return () => { io.disconnect(); window.removeEventListener('beforeprint', onPrint); };
  }, [shown]);
  if (shown) return <>{children}</>;
  return (
    <div ref={ref} role="status" aria-busy="true" aria-label={t('common.loading')} data-testid={testid ?? 'dash-lazy-skeleton'} className="card motion-shimmer bg-card2" style={{ minHeight }} />
  );
}
