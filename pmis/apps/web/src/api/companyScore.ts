import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from './client';

/** K5 (migration 0878): the company score, computed on read; the settings and the bounded adjustment. */
export const FACTORS = ['schedule', 'quality', 'snags', 'delays', 'cost_of_delay', 'completed_work', 'compliance', 'responsiveness'] as const;
export type ScoreFactor = (typeof FACTORS)[number];
export interface ScoreLine { factor: ScoreFactor; weight: number; value: number | null; source: 'computed' | 'none'; used_weight: number }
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
