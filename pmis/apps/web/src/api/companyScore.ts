import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from './client';

/** K5 (migration 0878): the company score, computed on read; the settings and the bounded adjustment. */
export const FACTORS = ['schedule', 'quality', 'snags', 'delays', 'cost_of_delay', 'completed_work', 'compliance', 'responsiveness'] as const;
export type ScoreFactor = (typeof FACTORS)[number];
export interface ScoreLine { factor: string; weight: number; value: number | null; source: 'computed' | 'custom' | 'none'; used_weight: number; label_en?: string; label_ar?: string }
export interface ScoreFlow {
  tasks: number; late_tasks: number; late_days: number; sites: number; started_in_time: number;
  avg_days_access_to_start: number | null; avg_days_assigned_to_access: number | null;
  po_value: number | null; rate_per_day: number | null; currency: string | null; delay_cost: number | null;
}
export interface CompanyScore {
  party_id: string; name: string; total: number | null; base: number | null; manual: boolean;
  adjustment: { points: number; reason: string } | null; factors: ScoreLine[]; flow: ScoreFlow;
}
export interface ScoreRanking { as_of: string; weights: Record<ScoreFactor, number>; adjust_bound: number; grace_days: number; items: CompanyScore[] }
export interface ScoreSettings {
  weights: Record<ScoreFactor, number>; adjust_bound: number; delay_ceiling: number; grace_days: number; cost_ceiling_pct: number; version: number; can_edit: boolean;
}
export type ScoreSettingsInput = Omit<ScoreSettings, 'version' | 'can_edit'>;

export const useCompanyScoreRanking = () =>
  useQuery({ queryKey: ['companyScore', 'ranking'], retry: false, queryFn: () => api.get<ScoreRanking>('/reports/company-score') });
export const useCompanyScore = (id: string | undefined) =>
  useQuery({ queryKey: ['companyScore', 'one', id], enabled: !!id, retry: false, queryFn: () => api.get<CompanyScore & { adjust_bound: number }>(`/companies/${id}/score`) });
export const useCompanyScoreSettings = () =>
  useQuery({ queryKey: ['companyScoreSettings'], retry: false, queryFn: () => api.get<ScoreSettings>('/settings/company-score') });
export const useSetCompanyScoreSettings = () => {
  const qc = useQueryClient();
  return useMutation<ScoreSettings, ApiError, { version: number; body: ScoreSettingsInput & { reason: string } }>({
    mutationFn: ({ version, body }) => api.put('/settings/company-score', { version, body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['companyScoreSettings'] }); void qc.invalidateQueries({ queryKey: ['companyScore'] }); },
  });
};
export const useSetCompanyScoreAdjustment = () => {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, { id: string; points: number; reason: string }>({
    mutationFn: ({ id, points, reason }) => api.post(`/companies/${id}/score/adjustment`, { body: { points, reason } }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['companyScore'] }),
  });
};

/** K8 (migration 1180): custom factors that read one measure of a closed list; weights come out of the built-in ones in proportion. */
export interface CustomFactor { code: string; label_en: string; label_ar: string; measure: string; good: number; bad: number; weight: number; party_types: string[]; enabled: boolean }
export interface CustomFactors { factors: CustomFactor[]; measures: string[]; version: number; can_edit: boolean }
export const useCustomFactors = () =>
  useQuery({ queryKey: ['companyScoreCustom'], retry: false, queryFn: () => api.get<CustomFactors>('/settings/company-score/custom-factors') });
export const useSetCustomFactors = () => {
  const qc = useQueryClient();
  return useMutation<CustomFactors, ApiError, { version: number; factors: CustomFactor[]; reason: string }>({
    mutationFn: ({ version, factors, reason }) => api.put('/settings/company-score/custom-factors', { version, body: { factors, reason } }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['companyScoreCustom'] }); void qc.invalidateQueries({ queryKey: ['companyScore'] }); },
  });
};

/** K7 (migration 1181): the scores frozen at the end of each month, and their trend. */
export interface HistoryRow {
  party_id: string; name: string; period: string; total: number | null; rank: number | null; rank_of: number | null;
  change?: number | null; direction?: 'up' | 'down' | 'flat' | 'none'; previous_period?: string | null;
}
export const useCompanyScoreHistory = (id: string | undefined) =>
  useQuery({ queryKey: ['companyScore', 'history', id], enabled: !!id, retry: false, queryFn: () => api.get<{ items: HistoryRow[] }>(`/companies/${id}/score/history`, { query: { months: 12 } }) });
export const useCompanyScoreMonth = (period: string | null) =>
  useQuery({ queryKey: ['companyScore', 'month', period], enabled: !!period, retry: false, queryFn: () => api.get<{ period: string; items: HistoryRow[] }>('/reports/company-score/history', { query: { period } }) });
export const useFreezeCompanyScore = () => {
  const qc = useQueryClient();
  return useMutation<{ period: string; written: number; skipped: number }, ApiError, { period: string; reason: string }>({
    mutationFn: ({ period, reason }) => api.post('/reports/company-score/freeze', { body: { period, reason } }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['companyScore'] }),
  });
};
