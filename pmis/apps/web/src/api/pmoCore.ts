import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "./client";
import type { BoardRow } from "./pmoFeatureBoards";

/** PMO core screens client (1D path B): foundation management, gate
 * execution, authority, settings-engine cards. Existing doors only. */
const KEY = "pmoCore";
type Body = Record<string, unknown>;

function useAct(invalidate: string[] = []) {
  const qc = useQueryClient();
  return useMutation({
    // DOM-02: a PUT carries If-Match from the edited row's row_version.
    mutationFn: (i: { method?: "post" | "put"; path: string; body: Body; version?: number }) =>
      i.method === "put" ? api.put(i.path, { body: i.body, version: i.version }) : api.post(i.path, { body: i.body }),
    onSettled: () => { for (const k of [KEY, ...invalidate]) qc.invalidateQueries({ queryKey: [k] }); },
  });
}
export const usePmoCoreAction = () => useAct(["pmoPortfolios", "pmoProjects", "pmoProject", "stage-gate-decisions"]);

const list = (path: string, enabled = true) => ({
  queryKey: [KEY, path], enabled,
  queryFn: async (): Promise<BoardRow[]> => {
    const d = await api.get<unknown>(path);
    if (Array.isArray(d)) return d as BoardRow[];
    const o = (d ?? {}) as Record<string, unknown>;
    for (const k of ["items", "rows", "members", "board", "goals", "executions", "delegations", "alternates", "revocations", "steps"]) {
      if (Array.isArray(o[k])) return o[k] as BoardRow[];
    }
    return [];
  },
});
export const usePmoCoreList = (path: string, enabled = true) => useQuery(list(path, enabled));
export const usePmoCoreGet = <T,>(path: string, enabled = true) =>
  useQuery({ queryKey: [KEY, path], enabled, queryFn: () => api.get<T>(path) });

/** Settings-engine one write door (PUT /settings/engine/value). */
export function useSaveEngineSetting() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (i: { key: string; value: unknown; reason: string; version?: number }) =>
      api.put("/settings/engine/value", {
        body: { key: i.key, scope: "global", value: i.value, reason: i.reason },
        ...(i.version !== undefined ? { version: i.version } : {}),
      }),
    onSettled: () => qc.invalidateQueries({ queryKey: [KEY] }),
  });
}

/** Current stored value of one engine key, from the defaults door. */
export const useEngineSetting = (key: string) =>
  useQuery({
    queryKey: [KEY, "engine", key],
    queryFn: async (): Promise<{ value: Record<string, unknown>; version?: number }> => {
      const d = await api.get<unknown>("/settings/engine/defaults").catch(() => null);
      const find = (v: unknown): Record<string, unknown> | null => {
        if (Array.isArray(v)) { for (const x of v) { const r = find(x); if (r) return r; } return null; }
        if (v && typeof v === "object") {
          const o = v as Record<string, unknown>;
          if (o.key === key) return o;
          for (const x of Object.values(o)) { const r = find(x); if (r) return r; }
        }
        return null;
      };
      const row = find(d);
      // DOM-09: scalar keys (bool/text) keep their scalar value; object
      // keys keep the object. Callers narrow by key kind.
      const value = row?.current ?? row?.value ?? row?.default_value ?? {};
      return { value: value as Record<string, unknown>,
        version: typeof row?.version === "number" ? row.version : undefined };
    },
  });
