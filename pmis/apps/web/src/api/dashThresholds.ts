import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type ApiError } from "./client";
import type { components } from "./schema";

type S = components["schemas"];

/** 0.15.2780 (settings review item 1): the dashboard thresholds. The setting is `dashboard.thresholds`; the defaults are the numbers the code used before. */
export type DashThresholds = S["DashboardThresholds"];
export type DashThresholdsInput = S["DashboardThresholdsInput"];

export const useDashThresholds = () =>
  useQuery({ queryKey: ["dashThresholds"], queryFn: () => api.get<DashThresholds>("/settings/dashboard-thresholds") });

export function useSetDashThresholds() {
  const qc = useQueryClient();
  return useMutation<DashThresholds, ApiError, { version: number; body: DashThresholdsInput & { reason: string } }>({
    mutationFn: ({ version, body }) => api.put("/settings/dashboard-thresholds", { version, body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ["dashThresholds"] }); void qc.invalidateQueries({ queryKey: ["dashboard"] }); },
  });
}
