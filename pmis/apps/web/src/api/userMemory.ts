import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "./client";

/** UX-13 phase 3 (contract 0.15.1402, migration 1402): the caller's own record memory (`records`) and recent filters (`recent_filters.<screen>`). */
export type ServerMemory = Record<string, unknown>;
const KEY = ["my-memory"] as const;

export const useMyMemory = (enabled = true) =>
  useQuery({
    queryKey: KEY,
    enabled,
    staleTime: 5 * 60_000,
    queryFn: async () => (await api.get<{ data: ServerMemory }>("/me/memory")).data,
  });

export function useMemoryOps() {
  const qc = useQueryClient();
  return {
    /** Saves one kind; the cache is updated first. An empty object or array removes it. */
    save: (kind: string, data: unknown) => {
      const cur = { ...(qc.getQueryData<ServerMemory>(KEY) ?? {}) };
      const empty = Array.isArray(data) ? data.length === 0 : !data || Object.keys(data as object).length === 0;
      if (empty) delete cur[kind]; else cur[kind] = data;
      qc.setQueryData(KEY, cur);
      return api.put(`/me/memory/${encodeURIComponent(kind)}`, { body: { data } }).catch((err: unknown) => { console.warn('[p1] userMemory.ts operation failed:', err instanceof Error ? err.name : 'unknown'); return undefined; });
    },
    /** The one-time, idempotent move of the browser memory; a kind already on the server is kept. */
    importMemory: useMutation({
      mutationFn: (data: ServerMemory) => api.post<{ imported: number; skipped: number; data: ServerMemory }>("/me/memory/import", { body: { data } }),
      onSuccess: (r) => qc.setQueryData(KEY, r.data),
    }),
  };
}
