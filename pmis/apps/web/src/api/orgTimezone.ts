import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { api, type ApiError } from "./client";
import type { components } from "./schema";
import { setOrgZone } from "@/lib/orgZone";

/** 0.15.2773 (settings review item 1): the organisation time zone, the setting `calc.timezone`. */
export type OrgTimezone = components["schemas"]["OrgTimezone"];

export const useOrgTimezone = (enabled = true) =>
  useQuery({ queryKey: ["orgTimezone"], queryFn: () => api.get<OrgTimezone>("/settings/org-timezone"), enabled, staleTime: 5 * 60_000 });

/** Keeps the date helpers on the organisation zone: call once in the signed-in shell. */
export function useSyncOrgZone(enabled: boolean): void {
  const q = useOrgTimezone(enabled);
  const tz = q.data?.timezone;
  setOrgZone(tz);
  useEffect(() => { setOrgZone(tz); }, [tz]);
}

export function useSetOrgTimezone() {
  const qc = useQueryClient();
  return useMutation<OrgTimezone, ApiError, { version: number; body: { timezone: string; reason: string } }>({
    mutationFn: ({ version, body }) => api.put("/settings/org-timezone", { version, body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ["orgTimezone"] }); },
  });
}
