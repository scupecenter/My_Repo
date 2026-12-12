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
    onSettled: () => { void qc.invalidateQueries({ queryKey: ["scopedSettings"] }); void qc.invalidateQueries({ queryKey: ["resolvedSettings"] }); },
  });
}

export function useDeleteScopedSetting() {
  const qc = useQueryClient();
  return useMutation<S["ScopedSettingDeleteResult"], ApiError, S["ScopedSettingDeleteInput"]>({
    mutationFn: (body) => api.del("/settings/scoped", { body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ["scopedSettings"] }); void qc.invalidateQueries({ queryKey: ["resolvedSettings"] }); },
  });
}

/** 0.15.9152: the effective value of one key for the caller and the layer it won at (admin.settings view). 404 means no layer holds the key. */
export type ResolvedSetting = { key: string; found: boolean; value: unknown; scope: SettingScope | null };
export const useResolvedSetting = (key: string, owner: { project?: string; device?: string }, enabled: boolean) =>
  useQuery({
    queryKey: ["resolvedSetting", key, owner.project ?? "", owner.device ?? ""],
    enabled: enabled && key.length > 0,
    retry: false,
    queryFn: () => api.get<ResolvedSetting>("/settings/resolved", { query: { key, project: owner.project || undefined, device: owner.device || undefined } }),
  });

/** 0.15.9156: the effective value and layer of the keys of the list on screen, in one read (same resolver as GET /settings/resolved). */
export type ResolvedSettingList = { items: ResolvedSetting[] };
export const useResolvedSettings = (keys: string[], owner: { project?: string; device?: string }, enabled: boolean) =>
  useQuery({
    queryKey: ["resolvedSettings", keys.join(","), owner.project ?? "", owner.device ?? ""],
    enabled: enabled && keys.length > 0,
    retry: false,
    queryFn: () => api.get<ResolvedSettingList>("/settings/resolved-many", { query: { keys: keys.slice(0, 200).join(","), project: owner.project || undefined, device: owner.device || undefined } }),
  });
