import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type ApiError } from "./client";

export interface Gap2OpsConfig {
  warehouse_auto_po: { enabled: boolean; register_key: string | null; record_type: string | null; group_by_supplier: boolean };
  pm_auto_wo: { enabled: boolean; lead_days: number };
  pm_profiles: { schedule_id: string; auto_generate: boolean; checklist: { label_en: string; label_ar?: string | null; required?: boolean }[]; spare_parts: { item_id: string; qty: number }[] }[];
  report_subscriptions: { enabled: boolean; max_subscribers: number };
  client_error_alert: { enabled: boolean; threshold: number; window_minutes: number; cooldown_minutes: number };
  settings_sandbox: { enabled: boolean; require_test_before_promote: boolean };
  retention: { enabled: boolean; deletion_enabled: boolean; grace_days: number; per_type: { type_key: string; retain_days: number; action: "hide" | "delete" }[] };
}
export interface Gap2Ops { version: number; config: Gap2OpsConfig; updated_at: string | null; updated_by: string | null }

export const useGap2Ops = () => useQuery({ queryKey: ["gap2Ops"], queryFn: () => api.get<Gap2Ops>("/settings/gap2-ops") });
export const useGap2ClientErrors = () => useQuery({ queryKey: ["gap2ClientErrors"], queryFn: () => api.get<Record<string, unknown>[]>("/settings/client-errors") });
export const useGap2Sandbox = () => useQuery({ queryKey: ["gap2Sandbox"], queryFn: () => api.get<Record<string, unknown>[]>("/settings/sandbox") });
export const useGap2Retention = () => useQuery({
  queryKey: ["gap2Retention"],
  queryFn: () => api.get<{ holds: Record<string, unknown>[]; queue: Record<string, unknown>[] }>("/settings/retention-legal"),
});
export const useGap2Subscriptions = () => useQuery({ queryKey: ["gap2Subscriptions"], queryFn: () => api.get<Record<string, unknown>[]>("/settings/report-subscriptions") });

export function useGap2Action() {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, { path: string; body?: unknown; version?: number; method?: "post" | "put" }>({
    mutationFn: ({ path, body, version, method }) =>
      method === "put" ? api.put(path, { body, version }) : api.post(path, { body }),
    onSettled: () => {
      for (const k of ["gap2Ops", "gap2ClientErrors", "gap2Sandbox", "gap2Retention", "gap2Subscriptions"]) {
        void qc.invalidateQueries({ queryKey: [k] });
      }
    },
  });
}
