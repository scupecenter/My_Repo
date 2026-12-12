import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';

/** Report Center (contract 0.15.10810): the ready report library and a run of one report. Reads only. */
export type ReportGroup = { key: string; label_en: string; label_ar: string };
export interface ReportLibraryItem {
  key: string; group: string; title_en: string; title_ar: string;
  group_by: 'state' | 'region' | 'record_type' | 'site_code';
  default_view: 'table' | 'grouped' | 'chart' | 'cards';
}
export interface ReportLibrary { groups: ReportGroup[]; items: ReportLibraryItem[] }
export interface ReportJoin { source: string; left: string; right: string; type?: 'inner' | 'left' }
export interface ReportRunInput {
  region_id?: number; from?: string; to?: string; company_id?: string;
  group_by?: 'state' | 'region' | 'record_type' | 'site_code'; join?: ReportJoin;
}
export interface ReportColumn { code: string; label_en: string; label_ar: string; kind: 'text' | 'number' | 'date' }
export interface ReportRun {
  key: string; title_en: string; title_ar: string; as_of: string; freshness: 'live';
  params: { region_id: number | null; from: string | null; to: string | null; company_id: string | null; group_by: ReportRunInput['group_by'] };
  columns: ReportColumn[]; rows: Record<string, unknown>[]; truncated: boolean;
  groups: { key: string; label: string; count: number; sums: Record<string, number> }[];
  totals: { count: number; sums: Record<string, number> };
  chart: { type: 'bar'; series: { label: string; value: number }[] };
}

export const useReportLibrary = () => useQuery({ queryKey: ['report-library'], queryFn: () => api.get<ReportLibrary>('/reports/ready/ready') });
export const useRunReport = () => useMutation<ReportRun, ApiError, { key: string; params?: ReportRunInput }>({
  mutationFn: ({ key, params }) => api.post<ReportRun>(`/reports/ready/${key}/run`, { body: params ?? {} }),
});

/** Saved report designs (migration 10810): options of one ready report, private or shared read only. */
export interface ReportDesignOptions {
  view?: 'table' | 'cards' | 'grouped' | 'chart'; region_id?: number; from?: string; to?: string;
  group_by?: 'state' | 'region' | 'record_type' | 'site_code'; join?: ReportJoin;
}
export interface ReportDesign {
  id: string; report_key: string; name: string; options: ReportDesignOptions; shared: boolean;
  mine: boolean; owner_name: string | null; updated_at: string;
}
export interface ReportDesigns { items: ReportDesign[] }
export interface ReportDesignInput { id?: string; report_key: string; name: string; options?: ReportDesignOptions; shared?: boolean }

export const useReportDesigns = (reportKey: string) => useQuery({ queryKey: ['report-designs', reportKey], enabled: !!reportKey, queryFn: () => api.get<ReportDesigns>('/reports/ready/designs', { query: { report_key: reportKey } }) });
export function useSaveReportDesign() {
  const qc = useQueryClient();
  return useMutation<ReportDesign, ApiError, ReportDesignInput>({
    mutationFn: (input) => api.put<ReportDesign>('/reports/ready/designs', { body: input }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['report-designs'] }),
  });
}
export function useRemoveReportDesign() {
  const qc = useQueryClient();
  return useMutation<void, ApiError, string>({
    mutationFn: (id) => api.del<void>(`/reports/designs/${id}`),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['report-designs'] }),
  });
}
