import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { api } from './client';
import { usePollMs } from './uiFeatures';

/**
 * Soft "… is editing this record" notice (contract 0.15.246, migration 0345; owner request 2026-11-27, research item 17). Advisory only:
 * nothing is locked. While the caller has a record open for editing, a heartbeat (30 s) keeps their row fresh (stale after 2 minutes), a stop
 * call removes it at once when the editor closes, and a poll (30 s, `X-PMIS-Live: 1`, so the timer never extends the idle timeout) lists the
 * other current editors. V1 covers register records (kind `record`). The interval is the setting ui.features polling.presence_seconds (0.15.849).
 */
export type EditPresenceEditor = { id: string; display_name: string; employee_id: string | null; since: string; field?: string | null };

const KEY = (kind: string, id: string) => ['edit-presence', kind, id] as const;
const LIVE = { headers: { 'X-PMIS-Live': '1' } };

export function useEditPresence(kind: 'record' | 'task', id: string | null | undefined, editing: boolean, field?: string | null) {
  const qc = useQueryClient();
  const poll = usePollMs().presence;
  const active = editing && !!id;
  useEffect(() => {
    if (!active || !id) return;
    // 0.15.1381: a cell edit (register grid) names the field; a whole-record edit leaves it out
    const ping = () => void api.post('/presence/editing', { body: { kind, entity_id: id, ...(field ? { field } : {}) } }).catch((err: unknown) => { console.warn('[p1] presence.ts operation failed:', err instanceof Error ? err.name : 'unknown'); return undefined; });
    ping();
    const timer = window.setInterval(ping, poll);
    return () => {
      window.clearInterval(timer);
      void api.post('/presence/editing/stop', { body: { kind, entity_id: id } }).catch(() => undefined);
      void qc.invalidateQueries({ queryKey: KEY(kind, id) });
    };
  }, [active, kind, id, field]); // eslint-disable-line react-hooks/exhaustive-deps
  return useQuery({
    queryKey: KEY(kind, id ?? ''),
    enabled: !!id,
    refetchInterval: poll,
    refetchIntervalInBackground: false,
    queryFn: () => api.get<{ editors: EditPresenceEditor[] }>('/presence/editing', { query: { kind, entity_id: id! }, ...LIVE }).then((r) => r.editors),
  });
}

/** Who is working (0.15.1372, migration 1372): one editor of one record of the register, with the record, since when, and the away flag. */
export type RegisterPresenceEditor = { id: string; display_name: string; employee_id: string | null; record_id: string; record_label: string; since: string; away: boolean; field?: string | null };

/**
 * The roster of one register (`GET /presence/editing/register`, contract 0.15.1372): the other people editing a record of it right now,
 * oldest heartbeat first. Polled like the record-level list (ui.features polling.presence_seconds, `X-PMIS-Live: 1`); `enabled` carries
 * the caller's Settings switch so an off surface never calls the endpoint.
 */
export function useRegisterPresence(key: string | null | undefined, enabled: boolean) {
  const poll = usePollMs().presence;
  return useQuery({
    queryKey: ['register-presence', key ?? ''],
    enabled: enabled && !!key,
    refetchInterval: poll,
    refetchIntervalInBackground: false,
    queryFn: () => api.get<{ editors: RegisterPresenceEditor[] }>('/presence/editing/register', { query: { key: key! }, ...LIVE }).then((r) => r.editors),
  });
}
