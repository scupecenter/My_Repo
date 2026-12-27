import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "./client";

/** Packages 34/41: updater feed + signed remote marketplace catalog (OFF default). */
export interface UpdaterRemoteConfig {
  updater_feed: { enabled: boolean; host: string; feed_url: string; support_centre_url: string; secret_configured: boolean; support_link?: string | null; fingerprint: string };
  remote_catalog: { enabled: boolean; host: string; catalog_url: string; vendor_key_configured: boolean; secret_configured: boolean; fingerprint: string };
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
