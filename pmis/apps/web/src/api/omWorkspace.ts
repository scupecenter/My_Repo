import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type ApiError } from "./client";
import type { components } from "./schema";

export type OmWorkspace = components["schemas"]["OmWorkspace"];
export type OmLifecycleSite = components["schemas"]["OmLifecycleSite"];
export type OmStage = OmLifecycleSite["stage"];
export type OmLifecycleTransitionInput = components["schemas"]["OmLifecycleTransitionInput"];
export type OmLifecycleTransition = components["schemas"]["OmLifecycleTransition"];

/** The eight O&M lifecycle stages in order (999990). */
export const OM_STAGES: OmStage[] = [
  "IN_EXECUTION",
  "READINESS",
  "PAC",
  "HYPERCARE_DLP",
  "FAULT",
  "CUSTOMER_SITE",
  "FAC",
  "RETENTION",
];

export function nextOmStage(stage: OmStage): OmStage | null {
  const i = OM_STAGES.indexOf(stage);
  return i >= 0 && i < OM_STAGES.length - 1 ? OM_STAGES[i + 1] : null;
}

/** GET /dashboard/om-workspace: the O&M dashboard inside the Dashboard engine. */
export const useOmWorkspace = (enabled = true) =>
  useQuery({
    queryKey: ["omWorkspace"],
    queryFn: ({ signal }) => api.get<OmWorkspace>("/dashboard/om-workspace", { signal }),
    enabled,
  });

/** POST one lifecycle step; the server re-checks module, region, sequence and gates. */
export function useOmLifecycleTransition() {
  const qc = useQueryClient();
  return useMutation<OmLifecycleTransition, ApiError, { siteId: string; body: OmLifecycleTransitionInput }>({
    mutationFn: ({ siteId, body }) =>
      api.post<OmLifecycleTransition>(`/dashboard/om-workspace/sites/${siteId}/lifecycle`, { body }),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ["omWorkspace"] });
    },
  });
}
