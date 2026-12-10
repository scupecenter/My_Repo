import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type ApiError } from "./client";
import type { components } from "./schema";

type S = components["schemas"];

/** 0.15.9152 (P-18): the four settings lists (system, project, user, device) and the read-only global list. */
export type ScopedSettingsList = S["ScopedSettingsList"];
export type ScopedSettingItem = S["ScopedSettingItem"];
export type SettingScope = ScopedSettingsList["scope"];
export type ScopedOwner = { project?: string; user?: string; device?: string };

export const useScopedSettings = (scope: SettingScope, owner: ScopedOwner, enabled: boolean) =>
  useQuery({
    queryKey: ["scopedSettings", scope, owner.project ?? "", owner.user ?? "", owner.device ?? ""],
    enabled,
    queryFn: () => api.get<ScopedSettingsList>("/settings/scoped", { query: {
      scope,
      project: scope === "project" ? owner.project : undefined,
      user: scope === "user" ? owner.user : undefined,
      device: scope === "device" ? owner.device : undefined,
    } }),
  });

export function useSaveScopedSetting() {
  const qc = useQueryClient();
  return useMutation<S["ScopedSettingSaveResult"], ApiError, S["ScopedSettingSaveInput"]>({
    mutationFn: (body) => api.put("/settings/scoped", { body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ["scopedSettings"] }); },
  });
}

export function useDeleteScopedSetting() {
  const qc = useQueryClient();
  return useMutation<S["ScopedSettingDeleteResult"], ApiError, S["ScopedSettingDeleteInput"]>({
    mutationFn: (body) => api.del("/settings/scoped", { body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ["scopedSettings"] }); },
  });
}
