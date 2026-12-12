import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from './client';
import type { components } from './schema';

type S = components['schemas'];
export type HolderEngineSettings = S['HolderEngineSettings'];
export type HolderEngineSettingsInput = S['HolderEngineSettingsInput'];
/** ENG-22: the holder engine switch (Settings > Workflow). */
export const useHolderEngineSettings = () => useQuery({ queryKey: ['holder-engine-settings'], queryFn: () => api.get<HolderEngineSettings>('/workflow/holder-engine/settings') });
export const useSetHolderEngineSettings = () => {
  const qc = useQueryClient();
  return useMutation<HolderEngineSettings, ApiError, { version: number } & HolderEngineSettingsInput>({
    mutationFn: ({ version, ...body }) => api.put('/workflow/holder-engine/settings', { version, body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['holder-engine-settings'] }); },
  });
};
