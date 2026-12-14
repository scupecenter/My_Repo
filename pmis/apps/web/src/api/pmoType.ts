import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type ApiError } from "./client";
import type { components } from "./schema";

type S = components["schemas"];

/** PMO-13 (decision PMO-D01): the PMO type setting — the effective type with its governance behavior. */
export type PmoType = S["PmoType"];
export type PmoGovernance = S["PmoGovernance"];
export type PmoTypeSetting = S["PmoTypeSetting"];
export type PmoTypeSaveResult = S["PmoTypeSaveResult"];
export type PmoGovernanceLimits = S["PmoGovernanceLimits"];

export const PMO_TYPES: PmoType[] = ["supportive", "controlling", "directive", "strategic"];

export const usePmoType = () =>
  useQuery({
    queryKey: ["pmoType"],
    queryFn: () => api.get<PmoTypeSetting>("/settings/pmo-type"),
  });

export function useSavePmoType() {
  const qc = useQueryClient();
  return useMutation<PmoTypeSaveResult, ApiError, S["PmoTypeSaveInput"]>({
    mutationFn: (body) => api.put("/settings/pmo-type", { body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ["pmoType"] }); },
  });
}
