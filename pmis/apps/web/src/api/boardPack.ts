import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "./client";
interface BoardPackSettings { enabled?: boolean; cadence?: string; format?: string; day_of_month?: number; hour_utc?: number; sections?: string[]; recipients?: string[];
  max_sections?: number; require_decisions_section?: boolean; require_exceptions_section?: boolean }
interface BoardPackItem { id: string; code: string; period: string; generated_at: string }
interface BoardPackList { schedule?: { next_run_at?: string }; items?: BoardPackItem[] }
export const useBoardPackSettings = () => useQuery({ queryKey: ["boardPackSettings"], retry: false,
  queryFn: () => api.get<{ settings: BoardPackSettings; version: number }>("/settings/board-pack") });
export const useBoardPacks = (enabled: boolean) => useQuery({ queryKey: ["boardPacks"], enabled, retry: false,
  queryFn: () => api.get<BoardPackList>("/reports/board-packs") });
export function useBoardPackSettingsSave() { const qc = useQueryClient();
  return useMutation({ mutationFn: (v: { body: Record<string, unknown>; version: number }) =>
    api.put("/settings/board-pack", { body: v.body, version: v.version }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ["boardPackSettings"] }); void qc.invalidateQueries({ queryKey: ["boardPacks"] }); } }); }
export function useTelecomCompute() { return useMutation({ mutationFn: () =>
  api.post<{ metrics?: unknown }>("/pmo-reports/metrics/telecom/compute", { body: { scope_key: "all" } }) }); }
