import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from './client';
import type { components } from './schema';

type S = components['schemas'];
export type MatReconSettings = S['MatReconSettings'];
export type MatReconSettingsInput = S['MatReconSettingsInput'];
export type MatReconRow = S['MatReconRow'];
export type MatReconSite = S['MatReconSite'];
/** B2: the computed material reconciliation of a site and its two switches (Settings > Registers > Derived values). */
export const useMatReconSettings = () => useQuery({ queryKey: ['mat-recon-settings'], queryFn: () => api.get<MatReconSettings>('/warehouse/reconciliation/settings') });
export const useSetMatReconSettings = () => {
  const qc = useQueryClient();
  return useMutation<MatReconSettings, ApiError, { version: number } & MatReconSettingsInput>({
    mutationFn: ({ version, ...body }) => api.put('/warehouse/reconciliation/settings', { version, body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['mat-recon-settings'] }); void qc.invalidateQueries({ queryKey: ['mat-recon-site'] }); },
  });
};
export const useMatReconSite = (siteId: string | undefined) => useQuery({ queryKey: ['mat-recon-site', siteId], enabled: Boolean(siteId), queryFn: () => api.get<MatReconSite>(`/warehouse/reconciliation/sites/${siteId}`) });
