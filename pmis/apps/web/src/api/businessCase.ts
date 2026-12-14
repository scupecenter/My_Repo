import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from './client';
import type { components } from './schema';

/** Business case, value economics, leakage and PIR (migration 11624). Rights and verdicts are decided by the server from the stored settings. */
type S = components['schemas'];
export type PmoBusinessCaseSettings = S['PmoBusinessCaseSettings'];
export type PmoBusinessCaseSettingsInput = S['PmoBusinessCaseSettingsInput'];
export type PmoBusinessCase = S['PmoBusinessCase'];
export type PmoBusinessCaseInput = S['PmoBusinessCaseInput'];
export type PmoBusinessCaseList = S['PmoBusinessCaseList'];
export type PmoBenefitsLeakageRegister = S['PmoBenefitsLeakageRegister'];

export const BC_KEY = ['pmo-business-cases'] as const;

export const useBusinessCaseSettings = () => useQuery({
  queryKey: [...BC_KEY, 'settings'], retry: false,
  queryFn: () => api.get<PmoBusinessCaseSettings>('/settings/pmo-business-case'),
});
export const useBusinessCases = () => useQuery({
  queryKey: [...BC_KEY, 'list'], retry: false,
  queryFn: () => api.get<PmoBusinessCaseList>('/pmo-business-cases'),
});
export const useBenefitsLeakageRegister = () => useQuery({
  queryKey: [...BC_KEY, 'leakage-register'], retry: false,
  queryFn: () => api.get<PmoBenefitsLeakageRegister>('/pmo-business-cases/leakage-register'),
});

export function useBusinessCaseOps() {
  const qc = useQueryClient();
  const opts = { onSettled: () => void qc.invalidateQueries({ queryKey: BC_KEY }) };
  return {
    saveSettings: useMutation<PmoBusinessCaseSettings, ApiError, PmoBusinessCaseSettingsInput & { version: number }>({
      mutationFn: ({ version, ...body }) => api.put('/settings/pmo-business-case', { version, body }), ...opts }),
    create: useMutation<PmoBusinessCase, ApiError, PmoBusinessCaseInput>({
      mutationFn: (body) => api.post('/pmo-business-cases', { body }), ...opts }),
    update: useMutation<PmoBusinessCase, ApiError, { id: string; version: number; body: PmoBusinessCaseInput }>({
      mutationFn: ({ id, version, body }) => api.put(`/pmo-business-cases/${id}`, { version, body }), ...opts }),
    decide: useMutation<PmoBusinessCase, ApiError, {
      id: string; version: number; action: 'submit' | 'approve' | 'reject' | 'pir_close';
      reason: string; go_live_date?: string | null; pir_lessons?: string | null;
      pir_verdict?: 'realised' | 'partially_realised' | 'not_realised' | null;
    }>({
      mutationFn: ({ id, version, ...body }) => api.post(`/pmo-business-cases/${id}/decide`, { version, body }), ...opts }),
  };
}
