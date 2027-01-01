import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { api } from './client';
import { usePollMs } from './uiFeatures';
import type { EditPresenceEditor } from './presence';

/**
 * Contract 0.15.10461 (migration 10461, C4-5): presence on a locked record. The heartbeat can name the field being edited;
 * the list carries the other editors with their fields plus the lock state of the record — the early warning for an editor
 * whose record is being locked while they edit. Presence is display only: it never blocks anyone and never replaces the lock.
 */
export type PresenceLockState = { locked: boolean; reason: string | null; locked_by: string | null; locked_at: string | null };
export type LockedRecordPresenceEditor = EditPresenceEditor & { editing_field: string | null };

const KEY = (kind: string, id: string) => ['locked-record-presence', kind, id] as const;
const LIVE = { headers: { 'X-Sham-Live': '1' } };

export function useLockedRecordPresence(kind: 'site' | 'company' | 'snag' | 'document', id: string | null | undefined, editing: boolean, field?: string) {
  const qc = useQueryClient();
  const poll = usePollMs().presence;
  const active = editing && !!id;
  useEffect(() => {
    if (!active || !id) return;
    const ping = () => void api.post('/presence/editing', { body: { kind, entity_id: id, ...(field ? { field } : {}) } }).catch((err: unknown) => { console.warn('[p1] swallowed error in presenceLocks.ts:', err instanceof Error ? err.name : 'unknown'); return undefined; });
    ping();
    const timer = window.setInterval(ping, poll);
    return () => {
      window.clearInterval(timer);
      void api.post('/presence/editing/stop', { body: { kind, entity_id: id } }).catch((err: unknown) => { console.warn('[p1] swallowed error in presenceLocks.ts:', err instanceof Error ? err.name : 'unknown'); return undefined; });
      void qc.invalidateQueries({ queryKey: KEY(kind, id) });
    };
  }, [active, kind, id, field]); // eslint-disable-line react-hooks/exhaustive-deps
  return useQuery({
    queryKey: KEY(kind, id ?? ''),
    enabled: !!id,
    refetchInterval: poll,
    refetchIntervalInBackground: false,
    queryFn: () => api.get<{ editors: LockedRecordPresenceEditor[]; lock: PresenceLockState }>('/presence/editing', { query: { kind, entity_id: id! }, ...LIVE }),
  });
}

/** Hide (or show again) the caller's own presence on this record. */
export async function hideOwnPresence(kind: string, id: string, hidden: boolean): Promise<void> {
  await api.post('/presence/editing/hide', { body: { kind, entity_id: id, hidden } });
}
