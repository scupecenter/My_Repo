import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type ApiError } from "./client";
import type { components } from "./schema";

type S = components["schemas"];

/** 0.15.4132 (links and relations gap 36): the dashboard thresholds. The setting is `workload.limits`; the defaults are the numbers the code used before. */
export type WorkloadLimits = S["WorkloadLimits"];
export type WorkloadLimitsInput = S["WorkloadLimitsInput"];

export const useWorkloadLimits = () =>
  useQuery({ queryKey: ["workloadLimits"], queryFn: () => api.get<WorkloadLimits>("/settings/workload-limits") });

export function useSetWorkloadLimits() {
  const qc = useQueryClient();
  return useMutation<WorkloadLimits, ApiError, { version: number; body: WorkloadLimitsInput & { reason: string } }>({
    mutationFn: ({ version, body }) => api.put("/settings/workload-limits", { version, body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ["workloadLimits"] }); void qc.invalidateQueries({ queryKey: ["dashboard"] }); },
  });
}
