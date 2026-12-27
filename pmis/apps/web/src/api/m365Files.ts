import { useQuery } from "@tanstack/react-query";
import { api } from "./client";

/** Packages 15 point 9: SharePoint/OneDrive read-only Mobile + Report Center surfaces (no secrets). */
export type M365Kind = "sharepoint" | "onedrive";
export interface M365MobileSummary {
  surface: "mobile"; connector: M365Kind; read_only: true; enabled: boolean;
  last_test_ok: boolean | null; last_test_at: string | null;
  events_total: number; events_ok: number; events_failed: number; links_total: number; last_event_at: string | null;
}
export interface M365ReportCenter {
  surface: "report_center"; connector: M365Kind; read_only: true; enabled: boolean;
  last_test_ok: boolean | null; last_test_at: string | null;
  totals: { events: number; ok: number; failed: number; links: number };
  by_operation: { key: string; count: number }[];
  by_status: { key: string; count: number }[];
  by_entity_type: { key: string; count: number }[];
  by_relation: { key: string; count: number }[];
  recent: { id: string | null; operation: string | null; status: string | null; created_at: string | null }[];
  recent_links: { id: string | null; entity_type: string | null; relation: string | null; created_at: string | null }[];
}
const base = (kind: M365Kind) => `/settings/integrations/external/${kind}/files`;
export const useM365MobileSummary = (kind: M365Kind) =>
  useQuery({ queryKey: ["m365MobileSummary", kind], queryFn: () => api.get<M365MobileSummary>(`${base(kind)}/mobile-summary`) });
export const useM365ReportCenter = (kind: M365Kind) =>
  useQuery({ queryKey: ["m365ReportCenter", kind], queryFn: () => api.get<M365ReportCenter>(`${base(kind)}/report-center`) });
