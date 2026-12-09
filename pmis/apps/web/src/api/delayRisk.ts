import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiError } from "./client";
import type { components } from "./schema";

/** N-137 (contract 0.15.1700): predictive delay risk of a site. Off until an admin turns it on in Settings > Dashboard. */
type S = components["schemas"];
export type DelayRisk = S["DelayRisk"];
export type DelayRiskInput = S["DelayRiskInput"];
export type DelayRiskList = S["DelayRiskList"];
export type DelayRiskSite = S["DelayRiskSite"];

export const useDelayRisk = () =>
  useQuery({
    queryKey: ["delayRisk"],
    queryFn: () => api.get<DelayRisk>("/settings/dashboard/delay-risk"),
  });

export function useSetDelayRisk() {
  const qc = useQueryClient();
  return useMutation<
    DelayRisk,
    ApiError,
    { version: number; body: DelayRiskInput & { reason: string } }
  >({
    mutationFn: ({ version, body }) =>
      api.put("/settings/dashboard/delay-risk", { version, body }),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ["delayRisk"] });
      void qc.invalidateQueries({ queryKey: ["delayRiskList"] });
    },
  });
}

/** The scores of the visible sites (empty while the switch is off). `enabled` false: do not draw the column or the widget. */
export const useDelayRiskList = (params: { band?: string; limit?: number } = {}) =>
  useQuery({
    queryKey: ["delayRiskList", params],
    queryFn: () => {
      const sp = new URLSearchParams();
      if (params.band) sp.set("band", params.band);
      sp.set("limit", String(params.limit ?? 500));
      return api.get<DelayRiskList>(`/dashboard/delay-risk?${sp.toString()}`);
    },
    staleTime: 60_000,
  });
