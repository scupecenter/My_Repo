import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "./client";
export interface GovernanceSettingsState { settings: Record<string, any>; version: number; updated_at: string | null }
export const useGovernanceSettings = () => useQuery({ queryKey: ["pmoGovernanceSettings"], retry: false,
  queryFn: () => api.get<GovernanceSettingsState>("/settings/pmo-governance") });
export const useGovernanceSection = (section: string, enabled: boolean) => useQuery({
  queryKey: ["pmoGovernance", section], enabled, retry: false,
  queryFn: () => api.get<{ items: any[]; [k: string]: any }>(`/pmo/governance/${section}`) });
export function useGovernanceSave(section: string) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: (body: Record<string, unknown>) => api.post(`/pmo/governance/${section}`, { body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ["pmoGovernance"] }); } });
}
export function useGovernanceDecide() {
  const qc = useQueryClient();
  return useMutation({ mutationFn: (v: { id: string; body: Record<string, unknown> }) =>
    api.post(`/pmo/governance/reprioritization/${v.id}/decide`, { body: v.body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ["pmoGovernance"] }); } });
}
export function useGovernanceSettingsSave() {
  const qc = useQueryClient();
  return useMutation({ mutationFn: (v: { body: Record<string, unknown>; version: number }) =>
    api.put<GovernanceSettingsState>("/settings/pmo-governance", { body: v.body, version: v.version }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ["pmoGovernanceSettings"] }); void qc.invalidateQueries({ queryKey: ["pmoGovernance"] }); } });
}
