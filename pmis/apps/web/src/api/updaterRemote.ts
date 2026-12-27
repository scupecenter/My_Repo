import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "./client";

/** Package 34: updater feed (OFF default). The remote catalog (package 41)
 * has exactly one door, /settings/marketplace/remote, used by the catalog
 * hooks below; there is no catalog secret and no second vendor key. */
export interface UpdaterRemoteConfig {
  updater_feed: { enabled: boolean; host: string; feed_url: string; support_centre_url: string;
    secret_configured: boolean; support_link: { usable: boolean; url: string | null }; fingerprint: string };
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
  useMutation<{ ok: boolean; detail: string; fingerprint: string }, Error, { updater_feed: Record<string, unknown> }>({
    mutationFn: (body) => api.post("/settings/updater/feed/test", { body }) });
export const useUpdaterFeedCheck = () =>
  useMutation({ mutationFn: (_v: void) => api.post("/settings/updater/feed/check", { body: {} }) });
export const useUpdaterFeedApply = () =>
  useMutation({ mutationFn: (body: { reason: string; fingerprint: string }) =>
    api.post("/settings/updater/feed/apply", { body }) });
export const useUpdaterSupportLink = () =>
  useQuery({ queryKey: ["updater-support-link"], retry: false,
    queryFn: () => api.get<{ enabled: boolean; usable: boolean; url: string | null }>("/settings/updater/support-link") });

/** Package 41: the one signed remote catalog door in MarketplaceService. */
export interface RemoteCatalogConfig {
  enabled: boolean; catalog_url: string; version: number; config_fingerprint: string;
}
export const useRemoteCatalogConfig = () =>
  useQuery({ queryKey: ["marketplace-remote-config"], retry: false,
    queryFn: () => api.get<RemoteCatalogConfig>("/settings/marketplace/remote") });
export function useSaveRemoteCatalog() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { enabled: boolean; catalog_url: string; reason: string }) =>
      api.put<RemoteCatalogConfig>("/settings/marketplace/remote", { body }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ["marketplace-remote-config"] }),
  });
}
export function useDeleteRemoteCatalog() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { reason: string }) => api.del("/settings/marketplace/remote", { body }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ["marketplace-remote-config"] }),
  });
}
export const useRemoteCatalog = () =>
  useMutation({ mutationFn: (_v: void) => api.post("/settings/marketplace/remote/browse", { body: {} }) });

/** Package 34 point 9: Updater/Support Mobile + Report Center (read-only, no secrets/URLs). */
export interface UpdaterMobileSummary {
  surface: "mobile"; connector: "updater_support"; read_only: true;
  enabled: boolean; host_configured: boolean; feed_configured: boolean; support_centre_configured: boolean;
  cases_total: number; cases_open: number; cases_breached: number; cases_resolved: number;
  last_case_at: string | null;
}
export interface UpdaterReportCenter {
  surface: "report_center"; connector: "updater_support"; read_only: true;
  enabled: boolean; host_configured: boolean; feed_configured: boolean; support_centre_configured: boolean;
  totals: { cases: number; open: number; breached: number; resolved: number };
  by_status: { key: string; count: number }[];
  by_severity: { key: string; count: number }[];
  recent: { id: string | null; status: string | null; severity: string | null; opened_at: string | null; resolved_at: string | null; breached: boolean }[];
}
export const useUpdaterMobileSummary = () =>
  useQuery({ queryKey: ["updater-mobile-summary"], retry: false, queryFn: () => api.get<UpdaterMobileSummary>("/settings/updater/mobile-summary") });
export const useUpdaterReportCenter = () =>
  useQuery({ queryKey: ["updater-report-center"], retry: false, queryFn: () => api.get<UpdaterReportCenter>("/settings/updater/report-center") });
