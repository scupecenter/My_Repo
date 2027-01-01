import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { api } from './client';
import { usePollMs } from './uiFeatures';

/**
 * Soft "… is editing this record" notice (contract 0.15.246, migration 0345; owner request 2026-11-27, research item 17). Advisory only:
 * nothing is locked. While the caller has a record open for editing, a heartbeat (30 s) keeps their row fresh (stale after 2 minutes), a stop
 * call removes it at once when the editor closes, and a poll (30 s, `X-Workspace-Live: 1`, so the timer never extends the idle timeout) lists the
 * other current editors. V1 covers register records (kind `record`). The interval is the setting ui.features polling.presence_seconds (0.15.849).
 */
type EditPresenceEditor = { id: string; display_name: string; employee_id: string | null; since: string };

const KEY = (kind: string, id: string) => ['edit-presence', kind, id] as const;
const LIVE = { headers: { 'X-Workspace-Live': '1' } };

export function useEditPresence(kind: 'record' | 'task', id: string | null | undefined, editing: boolean) {
  const qc = useQueryClient();
  const poll = usePollMs().presence;
  const active = editing && !!id;
  useEffect(() => {
    if (!active || !id) return;
    const ping = () => void api.post('/presence/editing', { body: { kind, entity_id: id } }).catch((err: unknown) => { console.warn('[presence-editing] failed:', err instanceof Error ? err.name : 'unknown'); return undefined; });
    ping();
    const timer = window.setInterval(ping, poll);
    return () => {
      window.clearInterval(timer);
      void api.post('/presence/editing/stop', { body: { kind, entity_id: id } }).catch((err: unknown) => { console.warn('[presence-editing-stop] failed:', err instanceof Error ? err.name : 'unknown'); return undefined; });
      void qc.invalidateQueries({ queryKey: KEY(kind, id) });
    };
  }, [active, kind, id]); // eslint-disable-line react-hooks/exhaustive-deps -- presence heartbeat keyed by active/kind/id; the sender identity must not restart it
  return useQuery({
    queryKey: KEY(kind, id ?? ''),
    enabled: !!id,
    refetchInterval: poll,
    refetchIntervalInBackground: false,
    queryFn: () => api.get<{ editors: EditPresenceEditor[] }>('/presence/editing', { query: { kind, entity_id: id! }, ...LIVE }).then((r) => r.editors),
  });
}
