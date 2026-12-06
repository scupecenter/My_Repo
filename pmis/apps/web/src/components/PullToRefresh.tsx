import { useQueryClient } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { StatusChip } from '@/components/ui';

const THRESHOLD = 80;

/**
 * UX-5: pull down at the top of a page on a touch screen to refresh what is on it. It refetches the queries the page already uses (the same reads, the same rights);
 * nothing is written. Touch only: a mouse or a pen never triggers it, and a gesture that starts inside a field, a dialog or a scrolled area is left alone.
 */
export function PullToRefresh() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [pull, setPull] = useState(0);
  const [busy, setBusy] = useState(false);
  const start = useRef<number | null>(null);
  useEffect(() => {
    const top = () => (document.scrollingElement?.scrollTop ?? 0) <= 0;
    const down = (e: TouchEvent) => {
      const el = e.target as Element | null;
      start.current = top() && e.touches.length === 1 && !el?.closest('input,textarea,select,[role="dialog"],[role="menu"],[data-no-ptr]') ? e.touches[0]!.clientY : null;
    };
    const move = (e: TouchEvent) => {
      if (start.current === null) return;
      const d = e.touches[0]!.clientY - start.current;
      if (d <= 0 || !top()) { start.current = null; setPull(0); return; }
      setPull(Math.min(d, THRESHOLD * 1.5));
    };
    const up = () => {
      const fire = start.current !== null && pull >= THRESHOLD;
      start.current = null; setPull(0);
      if (fire) { setBusy(true); void qc.invalidateQueries({ refetchType: 'active' }).finally(() => setTimeout(() => setBusy(false), 400)); }
    };
    window.addEventListener('touchstart', down, { passive: true });
    window.addEventListener('touchmove', move, { passive: true });
    window.addEventListener('touchend', up, { passive: true });
    return () => { window.removeEventListener('touchstart', down); window.removeEventListener('touchmove', move); window.removeEventListener('touchend', up); };
  }, [pull, qc]);
  if (!pull && !busy) return null;
  return (
    <div role="status" aria-live="polite" data-testid="pull-refresh" className="pointer-events-none fixed inset-x-0 top-2 z-[60] flex justify-center md:hidden" style={{ transform: `translateY(${busy ? 24 : Math.min(pull / 3, 28)}px)` }}>
      <StatusChip className="bg-card shadow"><RefreshCw size={14} aria-hidden className={busy ? 'animate-spin' : ''} />{busy ? t('tabbar.refreshing') : pull >= THRESHOLD ? t('tabbar.release') : t('tabbar.pull')}</StatusChip>
    </div>
  );
}
