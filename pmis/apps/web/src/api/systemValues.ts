import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type ApiError } from "./client";
import type { components } from "./schema";

type S = components["schemas"];

/** 0.15.2785 (SETTINGS-GAP): keys of the settings table the database reads, edited one group at a time in Settings > Data > System values. */
export type SystemValues = S["SystemValues"];
export type SystemValueItem = S["SystemValueItem"];
export type SystemValueData = number | boolean | string | (number | string)[];

export const useSystemValues = (group: string) =>
  useQuery({ queryKey: ["systemValues", group], queryFn: () => api.get<SystemValues>(`/settings/system-values/${group}`) });

export function useSetSystemValues(group: string) {
  const qc = useQueryClient();
  return useMutation<SystemValues, ApiError, { version: number; body: { values: Record<string, SystemValueData>; reason: string } }>({
    mutationFn: ({ version, body }) => api.put(`/settings/system-values/${group}`, { version, body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ["systemValues", group] }); },
  });
}
