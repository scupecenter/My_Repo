import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';

/** Contract 0.15.2300 (N-125): the HSE incident module on the Incidents & Security register. Off by default (setting hse.incidents). */
export interface HseConfig {
  enabled: boolean; rate_base_hours: number; recordable_types: string[]; recordable_severities: string[]; lost_time_types: string[];
  overdue_notice: { warn_days: number; repeat_days: number };
}
export type HseGroup = 'site' | 'region' | 'month' | 'severity' | 'type';
export interface HseRateRow { group_key: string; label: string; incidents: number; recordable: number; injured: number; lost_days: number; hours: number; rate: number | null }
export interface HseRates { from: string; to: string; group_by: HseGroup; rate_base_hours: number; items: HseRateRow[] }
export interface HseExposureRow { id: string; site_id: string; site_code: string; month: string; hours: number; note: string | null }
export interface HseSettings extends HseConfig { version: number }
export type HseSettingsPatch = Partial<Omit<HseConfig, never>>;

export const useHseConfig = () => useQuery({ queryKey: ['hseConfig'], queryFn: () => api.get<HseConfig>('/hse/incidents/config'), retry: false });
export const useHseRates = (from: string, to: string, groupBy: HseGroup, enabled: boolean) =>
  useQuery({ queryKey: ['hseRates', from, to, groupBy], enabled, queryFn: () => api.get<HseRates>('/hse/incidents/rates', { query: { from, to, group_by: groupBy } }) });
export const useHseExposure = (from: string, to: string, enabled: boolean) =>
  useQuery({ queryKey: ['hseExposure', from, to], enabled, queryFn: () => api.get<{ items: HseExposureRow[] }>('/hse/incidents/exposure', { query: { from, to } }) });

export function useSetHseExposure() {
  const qc = useQueryClient();
  return useMutation<{ id: string }, ApiError, { site_id: string; month: string; hours: number; note?: string }>({
    mutationFn: (body) => api.put('/hse/incidents/exposure', { body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['hseExposure'] }); void qc.invalidateQueries({ queryKey: ['hseRates'] }); },
  });
}
export function useRemoveHseExposure() {
  const qc = useQueryClient();
  return useMutation<void, ApiError, string>({
    mutationFn: (id) => api.del(`/hse/incidents/exposure/${id}`),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['hseExposure'] }); void qc.invalidateQueries({ queryKey: ['hseRates'] }); },
  });
}

export const useHseSettings = () => useQuery({ queryKey: ['hseSettings'], queryFn: () => api.get<HseSettings>('/hse/incidents/settings') });
export function useSetHseSettings() {
  const qc = useQueryClient();
  return useMutation<HseSettings, ApiError, { version: number; body: HseSettingsPatch & { reason: string } }>({
    mutationFn: ({ version, body }) => api.put('/hse/incidents/settings', { version, body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['hseSettings'] }); void qc.invalidateQueries({ queryKey: ['hseConfig'] }); void qc.invalidateQueries({ queryKey: ['hseRates'] }); },
  });
}
