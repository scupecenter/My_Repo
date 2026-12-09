import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type ApiError } from "./client";
import type { components } from "./schema";

/** 0.15.1473 (ENG-4): include the copy of the previous plan. Kept in the setting daily_plan.copy_previous. */
export type DailyPlanCopy = components["schemas"]["DailyPlanCopy"];
export const useDailyPlanCopy = () =>
  useQuery({
    queryKey: ["dailyPlanCopy"],
    queryFn: () => api.get<DailyPlanCopy>("/settings/daily-plan/copy-previous"),
  });
export function useSetDailyPlanCopy() {
  const qc = useQueryClient();
  return useMutation<DailyPlanCopy, ApiError, { version: number; body: { enabled: boolean; reason: string } }>({
    mutationFn: ({ version, body }) => api.put("/settings/daily-plan/copy-previous", { version, body }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["dailyPlanCopy"] }),
  });
}
