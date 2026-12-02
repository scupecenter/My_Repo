import { useMutation } from "@tanstack/react-query";
import { api, type ApiError } from "./client";
import type { components } from "./schema";

/** 0.15.2783 (settings review item 24): the settings bundle between environments. System Admin acting without delegation. */
export type SettingsBundle = components["schemas"]["SettingsBundle"];
export type SettingsTransferDiff = components["schemas"]["SettingsTransferDiff"];
export type TransferItem = SettingsTransferDiff["items"][number];

export function useSettingsTransferExport() {
  return useMutation<SettingsBundle, ApiError, void>({ mutationFn: () => api.get("/settings/transfer/export") });
}

export function useSettingsTransferPreview() {
  return useMutation<SettingsTransferDiff, ApiError, { bundle: unknown }>({
    mutationFn: (body) => api.post("/settings/transfer/preview", { body }),
  });
}

export function useSettingsTransferImport() {
  return useMutation<SettingsTransferDiff, ApiError, { bundle: unknown; reason: string; confirm: boolean }>({
    mutationFn: (body) => api.post("/settings/transfer/import", { body }),
  });
}
