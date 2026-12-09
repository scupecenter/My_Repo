import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type ApiError } from "./client";
import type { components } from "./schema";

type S = components["schemas"];

/** 0.15.3824 (GR-7c): the master switch of approval limits by amount. Off by default. */
export type ApprovalLimits = S["ApprovalLimitsSwitch"];

export const useApprovalLimits = () =>
  useQuery({ queryKey: ["approvalLimits"], queryFn: () => api.get<ApprovalLimits>("/settings/approval-limits") });

export function useSetApprovalLimits() {
  const qc = useQueryClient();
  return useMutation<ApprovalLimits, ApiError, { version: number; body: { enabled: boolean; reason: string } }>({
    mutationFn: ({ version, body }) => api.put("/settings/approval-limits", { version, body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ["approvalLimits"] }); },
  });
}
