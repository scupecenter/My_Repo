import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiError } from "./client";

/** Schedule health (migration 9534, F9 BEI part and F11): the thresholds and the read-only warning figures. */
export interface ScheduleHealthThresholds {
  bei_min: number;
  lag_max_pct: number;
  fs_min_pct: number;
  card_enabled: boolean;
}
export interface ScheduleHealthSettings {
  thresholds: ScheduleHealthThresholds;
  defaults: ScheduleHealthThresholds;
  updated_at: string | null;
  updated_by: { id: string; display_name: string; employee_id: string | null } | null;
  version: number;
  can_edit: boolean;
}
export interface ScheduleHealth {
  date: string;
  thresholds: ScheduleHealthThresholds;
  scope: {
    tasks_baseline_due: number;
    due_approved: number;
    dep_links: number;
    fs_links: number;
    lagged_links: number;
  };
  metrics: { bei: number | null; lag_pct: number | null; fs_pct: number | null };
  warnings: { check: "bei" | "lag" | "fs_share"; value: number; threshold: number }[];
}

export const useScheduleHealthSettings = () =>
  useQuery({
    queryKey: ["scheduleHealthSettings"],
    queryFn: () => api.get<ScheduleHealthSettings>("/settings/schedule-health"),
  });

export function useSetScheduleHealth() {
  const qc = useQueryClient();
  return useMutation<
    ScheduleHealthSettings,
    ApiError,
    { version: number; body: ScheduleHealthThresholds & { reason: string } }
  >({
    mutationFn: ({ version, body }) => api.put("/settings/schedule-health", { version, body }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ["scheduleHealthSettings"] }),
  });
}

export const useScheduleHealth = (regionId?: string) =>
  useQuery({
    queryKey: ["scheduleHealth", regionId ?? ""],
    queryFn: () =>
      api.get<ScheduleHealth>(`/dashboard/schedule-health${regionId ? `?region_id=${regionId}` : ""}`),
  });
