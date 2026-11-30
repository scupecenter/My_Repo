import { useEffect, useRef } from 'react';
import { useMemoryOps, useMyMemory } from '@/api/userMemory';
import { exportRecordMemory, hydrateRecordMemory, setRecordMemoryPersist } from '@/lib/recordMemory';
import { legacyRecentFilters } from '@/lib/recentFilters';

/**
 * UX-13 phase 3: keeps the signed-in user's record memory and recent filters on the server. Once per page load and user it sends what this browser holds
 * for the kinds the server does not have yet (idempotent import, the server copy wins), then takes the server's record memory as the truth and saves
 * every later change (400 ms after the last one, and when the page is hidden). Renders nothing.
 */
export function MemorySync({ userId }: { userId: string }) {
  const q = useMyMemory(true);
  const ops = useMemoryOps();
  const done = useRef<string | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const pending = useRef<unknown>(null);
  const opsRef = useRef(ops); opsRef.current = ops;

  useEffect(() => {
    if (!q.isSuccess || done.current === userId) return;
    done.current = userId;
    const srv = q.data ?? {};
    const mine: Record<string, unknown> = {};
    const rec = exportRecordMemory();
    if (rec && !srv.records) mine.records = rec;
    for (const [k, v] of Object.entries(legacyRecentFilters())) if (!srv[k]) mine[k] = v;
    if (Object.keys(mine).length) opsRef.current.importMemory.mutate(mine);
    if (srv.records) hydrateRecordMemory(srv.records);
  }, [q.isSuccess, q.data, userId]);

  useEffect(() => {
    const flush = () => { window.clearTimeout(timer.current); const m = pending.current; pending.current = null; if (m) void opsRef.current.save('records', m); };
    setRecordMemoryPersist((m) => { pending.current = m; window.clearTimeout(timer.current); timer.current = window.setTimeout(flush, 400); });
    const hide = () => { if (document.visibilityState === 'hidden') flush(); };
    document.addEventListener('visibilitychange', hide);
    return () => { setRecordMemoryPersist(null); document.removeEventListener('visibilitychange', hide); flush(); };
  }, []);
  return null;
}
