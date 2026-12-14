import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "./client";
export const useBoardPackSettings = () => useQuery({ queryKey: ["boardPackSettings"], retry: false,
  queryFn: () => api.get<{ settings: Record<string, any>; version: number }>("/settings/board-pack") });
export const useBoardPacks = (enabled: boolean) => useQuery({ queryKey: ["boardPacks"], enabled, retry: false,
  queryFn: () => api.get<any>("/reports/board-packs") });
export function useBoardPackSettingsSave() { const qc = useQueryClient();
  return useMutation({ mutationFn: (v: { body: Record<string, unknown>; version: number }) =>
    api.put("/settings/board-pack", { body: v.body, version: v.version }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ["boardPackSettings"] }); void qc.invalidateQueries({ queryKey: ["boardPacks"] }); } }); }
export function useTelecomCompute() { return useMutation({ mutationFn: () =>
  api.post<any>("/pmo-reports/metrics/telecom/compute", { body: { scope_key: "all" } }) }); }
