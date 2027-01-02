import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "./client";

/** UX-13 phase 2 (contract 0.15.1401, migration 1401): the caller's own table preferences per screen, kept on the server. */
export type ServerTablePrefs = Record<string, Record<string, unknown>>;
const KEY = ["my-table-prefs"] as const;

export const useMyTablePrefs = (enabled = true) =>
  useQuery({
    queryKey: KEY,
    enabled,
    staleTime: 5 * 60_000,
    queryFn: async () => (await api.get<{ prefs: ServerTablePrefs }>("/me/table-prefs")).prefs,
  });

export function useTablePrefOps() {
  const qc = useQueryClient();
  const patch = (screen: string, prefs: Record<string, unknown> | null) => {
    const cur = { ...(qc.getQueryData<ServerTablePrefs>(KEY) ?? {}) };
    if (prefs && Object.keys(prefs).length) cur[screen] = prefs; else delete cur[screen];
    qc.setQueryData(KEY, cur);
  };
  return {
    /** Saves one screen right away; the cache is updated first so other tables of the same screen see it. */
    save: (screen: string, prefs: Record<string, unknown>) => {
      patch(screen, prefs);
      return api.put(`/me/table-prefs/${encodeURIComponent(screen)}`, { body: { prefs } }).catch((err: unknown) => { console.warn('[p1] tablePrefs.ts operation failed:', err instanceof Error ? err.name : 'unknown'); return undefined; });
    },
    /** The one-time, idempotent move of the browser preferences; a screen already on the server is kept. */
    importPrefs: useMutation({
      mutationFn: (prefs: ServerTablePrefs) => api.post<{ imported: number; skipped: number; prefs: ServerTablePrefs }>("/me/table-prefs/import", { body: { prefs } }),
      onSuccess: (r) => qc.setQueryData(KEY, r.prefs),
    }),
  };
}
