import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type ApiError } from "./client";
import type { components } from "./schema";

type S = components["schemas"];

/** 0.15.4873 (SET-PROP-1): the organisation time zone. The setting is `calc.timezone`; the default is Africa/Tripoli, the zone used before. */
export type OrgTimeZone = S["OrgTimeZone"];

export const useOrgTimeZone = () =>
  useQuery({ queryKey: ["org-time-zone"], queryFn: () => api.get<OrgTimeZone>("/settings/time-zone") });

export function useSetOrgTimeZone() {
  const qc = useQueryClient();
  return useMutation<OrgTimeZone, ApiError, { version: number; body: { time_zone: string; reason: string } }>({
    mutationFn: ({ version, body }) => api.put("/settings/time-zone", { version, body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ["org-time-zone"] }); },
  });
}
