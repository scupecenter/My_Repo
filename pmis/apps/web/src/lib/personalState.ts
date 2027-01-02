import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError } from '@/api/client';
import { loadPref, savePref } from '@/lib/localPref';

/**
 * U-13: the one personal state store. `usePersonalState(key, fallback)` reads the local value at once (the same localStorage as before, under `pmis.ps.<key>`),
 * then adopts the server value of the signed-in person when there is one, so favourites, recents, pins and widths follow the person to another device.
 * A change is written locally first and sent to the server (GET/PUT /me/state/{key}) a moment later with the version it read; a stale version reloads and
 * tries once more. The server keeps only the caller's own rows. Without a session the hook stays local. Never throws: a failed sync keeps the local value.
 */
export interface StateEntry { value: unknown; version: number }
export const PS_PREFIX = 'pmis.ps.';
export const PS_KEY = /^[a-z0-9][a-z0-9._:-]{0,79}$/;
const QK = ['me', 'state'];

export function usePersonalState<T>(key: string, fallback: T, opts: { enabled?: boolean } = {}): [T, (v: T) => void, () => void] {
  const enabled = opts.enabled ?? true;
  const qc = useQueryClient();
  const valid = PS_KEY.test(key);
  const [value, setValue] = useState<T>(() => loadPref<T>(PS_PREFIX + key, fallback));
  const server = useQuery({ queryKey: QK, enabled: enabled && valid, staleTime: 5 * 60_000, retry: false, queryFn: async () => (await api.get<{ items: Record<string, StateEntry> }>('/me/state')).items });
  const version = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dirty = useRef(false);
  const serverEntry = server.data?.[key];
  useEffect(() => {
    if (serverEntry) { version.current = serverEntry.version; if (!dirty.current) { setValue(serverEntry.value as T); savePref(PS_PREFIX + key, serverEntry.value); } }
  }, [serverEntry, key]);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  const push = useCallback(async (v: unknown): Promise<void> => {
    const put = async (): Promise<boolean> => {
      try {
        const r = await api.put<StateEntry>(`/me/state/${key}`, { body: { value: v, version: version.current } });
        version.current = r.version; dirty.current = false;
        qc.setQueryData<Record<string, StateEntry>>(QK, (old) => ({ ...(old ?? {}), [key]: { value: v, version: r.version } }));
        return true;
      } catch (e) {
        if (e instanceof ApiError && e.status === 412) return false;
        /* offline, signed out or refused: the local value stays */
        return true;
      }
    };
    if (!(await put())) {
      try { const cur = await api.get<StateEntry>(`/me/state/${key}`); version.current = cur.version; } catch { version.current = 0; }
      await put();
    }
  }, [key, qc]);

  const set = useCallback((v: T) => {
    setValue(v); savePref(PS_PREFIX + key, v);
    if (!enabled || !valid) return;
    dirty.current = true;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => { void push(v); }, 500);
  }, [key, enabled, valid, push]);

  const reset = useCallback(() => {
    setValue(fallback); try { localStorage.removeItem(PS_PREFIX + key); } catch { /* ignore */ }
    if (timer.current) clearTimeout(timer.current);
    dirty.current = false; version.current = 0;
    if (enabled && valid) void api.del(`/me/state/${key}`).then(() => qc.setQueryData<Record<string, StateEntry>>(QK, (old) => { const n = { ...(old ?? {}) }; delete n[key]; return n; })).catch((err: unknown) => { console.warn('[p1] personalState.ts operation failed:', err instanceof Error ? err.name : 'unknown'); return undefined; });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, enabled, valid, qc]);

  return [value, set, reset];
}

/** Reset my view: remove every personal value of the caller under a prefix ('' = all), here and on the server. */
export async function resetPersonalState(prefix = ''): Promise<void> {
  try {
    const gone: string[] = [];
    for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k && k.startsWith(PS_PREFIX + prefix)) gone.push(k); }
    gone.forEach((k) => localStorage.removeItem(k));
  } catch { /* ignore */ }
  try { await api.post('/me/state/reset', { body: { prefix } }); } catch { /* ignore */ }
}
