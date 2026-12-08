import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type ApiError } from "./client";
import type { components } from "./schema";

type S = components["schemas"];

/** 0.15.2772 (settings review item 3): the hour of the nightly jobs and run-now. The setting is `jobs.hours`; the defaults are the hours the code used before. */
export type Schedules = S["Schedules"];
export type SchedulesInput = S["SchedulesInput"];
export type RunNowCode = "daily" | "notification_policy" | "storage_purge" | "malware_rescan" | "integrity";

export const useSchedules = () =>
  useQuery({ queryKey: ["schedules"], queryFn: () => api.get<Schedules>("/settings/schedules") });

export function useSetSchedules() {
  const qc = useQueryClient();
  return useMutation<Schedules, ApiError, { version: number; body: SchedulesInput & { reason: string } }>({
    mutationFn: ({ version, body }) => api.put("/settings/schedules", { version, body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ["schedules"] }); },
  });
}

export function useRunNow() {
  const qc = useQueryClient();
  return useMutation<{ job: string; started: boolean }, ApiError, { code: RunNowCode; reason: string }>({
    mutationFn: (body) => api.post("/settings/schedules/run-now", { body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ["job-runs"] }); },
  });
}
