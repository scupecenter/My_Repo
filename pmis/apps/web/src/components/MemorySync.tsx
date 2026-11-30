import { useEffect, useRef } from 'react';
import { useMemoryOps, useMyMemory } from '@/api/userMemory';
import { hydrateRecordMemory, setRecordMemoryPersist } from '@/lib/recordMemory';

/**
 * UX-13 phase 3: keeps the signed-in user's record memory on the server once the server holds it. When the server has a `records` kind it is the truth:
 * the web takes it and saves every later change (400 ms after the last one, and when the page is hidden). When the server has nothing yet the app behaves
 * exactly as before this feature: the old browser keys are read and written locally only.
 * The old keys are NOT user-scoped, so they are never sent to the server automatically: on a shared browser there is no way to know whose they are.
 * They stay untouched until the person makes an explicit migration choice (phase 6, MigrationChoice; see docs/specs/browser-to-server-storage.md).
 * Renders nothing.
 */
export function MemorySync({ userId }: { userId: string }) {
  const q = useMyMemory(true);
  const ops = useMemoryOps();
  const timer = useRef<number | undefined>(undefined);
  const pending = useRef<unknown>(null);
  const opsRef = useRef(ops); opsRef.current = ops;

  useEffect(() => {
    if (!q.isSuccess) return;
    const srv = q.data ?? {};
    if (srv.records) hydrateRecordMemory(srv.records);
    // Only a server-backed memory is kept on the server. Without `records` the browser keys stay a purely local store (no movement either way).
    if (!srv.records) { setRecordMemoryPersist(null); return; }
    const flush = () => { window.clearTimeout(timer.current); const m = pending.current; pending.current = null; if (m) void opsRef.current.save('records', m); };
    setRecordMemoryPersist((m) => { pending.current = m; window.clearTimeout(timer.current); timer.current = window.setTimeout(flush, 400); });
    const hide = () => { if (document.visibilityState === 'hidden') flush(); };
    document.addEventListener('visibilitychange', hide);
    return () => { setRecordMemoryPersist(null); document.removeEventListener('visibilitychange', hide); flush(); };
  }, [q.isSuccess, q.data, userId]);
  return null;
}
