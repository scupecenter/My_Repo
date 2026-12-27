import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "./client";

/** Packages 34/41: updater feed + signed remote marketplace catalog (OFF default). */
export interface UpdaterRemoteConfig {
  updater_feed: { enabled: boolean; host: string; feed_url: string; support_centre_url: string; fingerprint: string };
  remote_catalog: { enabled: boolean; host: string; catalog_url: string; vendor_key_configured: boolean; fingerprint: string };
}
export const useUpdaterRemoteConfig = () =>
  useQuery({ queryKey: ["updater-remote-config"], retry: false, queryFn: () => api.get<UpdaterRemoteConfig>("/settings/updater/config") });
export function useSaveUpdaterRemoteConfig() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: Record<string, unknown> & { reason: string }) => api.put<UpdaterRemoteConfig>("/settings/updater/config", { body }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ["updater-remote-config"] }),
  });
}
export function useWipeUpdaterRemote() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { key: string; reason: string }) => api.post("/settings/updater/wipe", { body: v }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ["updater-remote-config"] }),
  });
}
export const useUpdaterFeedTest = () =>
  useMutation({ mutationFn: () => api.post("/settings/updater/feed/test", { body: {} }) });
export const useRemoteCatalog = () =>
  useMutation({ mutationFn: () => api.post("/settings/marketplace/remote-catalog", { body: {} }) });
