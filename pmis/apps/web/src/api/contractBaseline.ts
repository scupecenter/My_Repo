import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from './client';
import type { components } from './schema';

type S = components['schemas'];
export type ContractBaselineSettings = S['ContractBaselineSettings'];
export type ContractBaselineSettingsInput = S['ContractBaselineSettingsInput'];
/** ENG-22: the contract baseline switch (Settings > Workflow). */
export const useContractBaselineSettings = () => useQuery({ queryKey: ['contract-baseline-settings'], queryFn: () => api.get<ContractBaselineSettings>('/warehouse/contract-baseline/settings') });
export const useSetContractBaselineSettings = () => {
  const qc = useQueryClient();
  return useMutation<ContractBaselineSettings, ApiError, { version: number } & ContractBaselineSettingsInput>({
    mutationFn: ({ version, ...body }) => api.put('/warehouse/contract-baseline/settings', { version, body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['contract-baseline-settings'] }); },
  });
};
