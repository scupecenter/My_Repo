import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "./client";

/** Package 34: updater feed (OFF default). Package 41 remote catalog is
 * read/saved/deleted only through its own MarketplaceService door below. */
export interface UpdaterRemoteConfig {
  updater_feed: { enabled: boolean; host: string; feed_url: string; support_centre_url: string; fingerprint: string;
    support_link: { url: string | null; usable: boolean; probed: boolean; ok: boolean; detail: string };
    current_version: string; approved_version: string; signing_key_configured: boolean };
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
export interface UpdaterFeedTestResult { ok: boolean; detail: string; fingerprint: string }
export const useUpdaterFeedTest = () =>
  useMutation({ mutationFn: (body: Record<string, unknown>) => api.post<UpdaterFeedTestResult>("/settings/updater/feed/test", { body }) });
export const useUpdaterFeedCheck = () =>
  useMutation({ mutationFn: () => api.post("/settings/updater/feed/check", { body: {} }) });
export function useUpdaterFeedApply() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { reason: string; fingerprint: string }) => api.post("/settings/updater/feed/apply", { body: v }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ["updater-remote-config"] }),
  });
}
/** Package 41 door (MarketplaceService): sealed secret, presence only. */
export interface RemoteCatalogConfig { enabled: boolean; catalog_url: string; secret_configured: boolean; version: number; config_fingerprint: string }
export const useRemoteCatalogConfig = () =>
  useQuery({ queryKey: ["marketplace-remote-config"], retry: false, queryFn: () => api.get<RemoteCatalogConfig>("/settings/marketplace/remote") });
export function useSaveRemoteCatalog() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { enabled: boolean; catalog_url: string; secret?: string; reason: string }) =>
      api.put<RemoteCatalogConfig>("/settings/marketplace/remote", { body }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ["marketplace-remote-config"] }),
  });
}
export function useDeleteRemoteCatalog() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { reason: string }) => api.del("/settings/marketplace/remote", { body: v }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ["marketplace-remote-config"] }),
  });
}
export const useRemoteCatalog = () =>
  useMutation({ mutationFn: () => api.post("/settings/marketplace/remote/browse", { body: {} }) });
