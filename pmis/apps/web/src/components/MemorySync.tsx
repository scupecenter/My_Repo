import { useEffect, useRef } from 'react';
import { useMemoryOps, useMyMemory } from '@/api/userMemory';
import { hydrateRecordMemory, setRecordMemoryPersist } from '@/lib/recordMemory';

/**
 * UX-13 phase 3: the signed-in user's record memory is server-backed, always. The server is the truth: the web takes it (an empty memory when the
 * server has nothing yet) and saves every later change (400 ms after the last one, and when the page is hidden). Phase 6 hardening (shared-browser
 * isolation): the old browser keys are never read for state and never written here - they carry no user id, so using them for an unconfirmed account
 * would expose one account's records to another on a shared browser. They wait, untouched, for the explicit migration choice (phase 6, MigrationChoice;
 * see docs/specs/browser-to-server-storage.md). Renders nothing.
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
    hydrateRecordMemory(srv.records ?? { pins: [], recent: [], seen: {} });
    const flush = () => { window.clearTimeout(timer.current); const m = pending.current; pending.current = null; if (m) void opsRef.current.save('records', m); };
    setRecordMemoryPersist((m) => { pending.current = m; window.clearTimeout(timer.current); timer.current = window.setTimeout(flush, 400); });
    const hide = () => { if (document.visibilityState === 'hidden') flush(); };
    document.addEventListener('visibilitychange', hide);
    return () => { setRecordMemoryPersist(null); document.removeEventListener('visibilitychange', hide); flush(); };
  }, [q.isSuccess, q.data, userId]);
  return null;
}
