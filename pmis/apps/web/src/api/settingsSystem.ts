import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';
import type { components } from './schema';

type S = components['schemas'];

/** The settings-of-settings system setting (migration 10182, contract 0.15.10182). */
export type SettingsSystem = S['SettingsSystem'];
export type SettingsSystemNotify = S['SettingsSystemNotify'];
export type SettingsSystemInput = S['SettingsSystemInput'];

/** GET /settings/system: the sensitive-change notification setting. Admins only; anyone else reads an empty set (no error shown). */
export const useSettingsSystem = () =>
  useQuery({ queryKey: ['settings-system'], retry: false, staleTime: 60_000, queryFn: () => api.get<SettingsSystem>('/settings/system') });

/** PUT /settings/system: a System Admin or an all-regions delegate of admin.settings, a reason and If-Match. */
export function useSaveSettingsSystem() {
  const qc = useQueryClient();
  return useMutation<SettingsSystem, ApiError, { notify: SettingsSystemNotify; reason: string; version: number }>({
    mutationFn: (v) =>
      api.put<SettingsSystem>('/settings/system', { version: v.version, body: { notify: v.notify, reason: v.reason } }),
    onSuccess: (r) => qc.setQueryData(['settings-system'], r),
  });
}
