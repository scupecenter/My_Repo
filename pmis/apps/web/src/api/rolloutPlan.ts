import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "./client";

export interface RolloutSettings {
  enabled: boolean;
  import: { max_lines: number; require_source_hash: boolean; allow_unmatched_sites: boolean;
    duplicate_policy: "reject" | "skip" };
  generation: { create_task_instances: boolean; create_wbs_nodes: boolean; require_wbs_enabled: boolean;
    update_planned_dates: boolean; never_touch_done: boolean; hide_removed_lines: boolean };
  approval: { require_approval: boolean; separation_of_duties: boolean; ai_draft_requires_human: boolean };
  notifications: { notify_on_preview: boolean; notify_on_approved: boolean; notify_on_applied: boolean;
    notify_project_members: boolean; notify_system_admins: boolean };
  ai: { enabled: boolean; draft_only: boolean };
  dashboard: { show_in_pmo: boolean };
  retention: { keep_versions: number };
}
export interface RolloutSettingsState { settings: RolloutSettings; version: number; updated_at: string | null }
export interface RolloutPlanItem {
  id: string; project_id: string; code: string; name_en: string; name_ar?: string | null;
  version_no: number; status: string; source_kind: string;
  diff?: Record<string, number>; summary?: Record<string, unknown>;
  created_at: string;
}
export interface RolloutMetrics {
  plans_by_status: Record<string, number>; lines: number; generated_tasks: number;
  generated_wbs_nodes: number; error_lines: number;
}

export const useRolloutSettings = () => useQuery({ queryKey: ["rolloutSettings"], retry: false,
  queryFn: () => api.get<RolloutSettingsState>("/settings/rollout-plan") });

export function useRolloutSettingsSave() {
  const qc = useQueryClient();
  return useMutation({ mutationFn: (v: { body: Record<string, unknown>; version: number }) =>
    api.put<RolloutSettingsState>("/settings/rollout-plan", { body: v.body, version: v.version }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ["rolloutSettings"] });
      void qc.invalidateQueries({ queryKey: ["rolloutPlans"] }); } });
}

export const useRolloutPlans = (enabled: boolean) => useQuery({
  queryKey: ["rolloutPlans"], enabled, retry: false,
  queryFn: () => api.get<{ items: RolloutPlanItem[] }>("/pmo/rollout-plans") });

export const useRolloutMetrics = (enabled: boolean) => useQuery({
  queryKey: ["rolloutMetrics"], enabled, retry: false,
  queryFn: () => api.get<RolloutMetrics>("/pmo/rollout-plans/metrics") });

export function useRolloutAction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { path: string; body: Record<string, unknown> }) =>
      api.post(v.path, { body: v.body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ["rolloutPlans"] });
      void qc.invalidateQueries({ queryKey: ["rolloutMetrics"] }); } });
}
