import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from './client';
import type { components } from './schema';

/** Favourite UI profile (contract 0.15.881): the caller's own profiles and the admin default of the display choices. */
export type UiProfile = components['schemas']['UiProfile'];
export type UiProfileInput = components['schemas']['UiProfileInput'];
export type UiProfilePatch = components['schemas']['UiProfilePatch'];
export type UiProfileDefault = components['schemas']['UiProfileDefault'];
export type UiProfileDefaultValues = components['schemas']['UiProfileDefaultValues'];

export const useUiProfiles = () => useQuery({ queryKey: ['ui-profiles'], retry: false, staleTime: 30_000, queryFn: () => api.get<{ items: UiProfile[] }>('/ui-profiles') });

export function useUiProfileOps() {
  const qc = useQueryClient();
  const settle = () => void qc.invalidateQueries({ queryKey: ['ui-profiles'] });
  return {
    save: useMutation<UiProfile, ApiError, UiProfileInput>({ mutationFn: (body) => api.post('/ui-profiles', { body }), onSuccess: settle }),
    update: useMutation<UiProfile, ApiError, { id: string; patch: UiProfilePatch }>({ mutationFn: ({ id, patch }) => api.patch(`/ui-profiles/${id}`, { body: patch }), onSuccess: settle }),
    archive: useMutation<UiProfile, ApiError, string>({ mutationFn: (id) => api.post(`/ui-profiles/${id}/archive`), onSuccess: settle }),
  };
}

export const useUiProfileDefault = () => useQuery({ queryKey: ['ui-profile-default'], retry: false, staleTime: 60_000, queryFn: () => api.get<UiProfileDefault>('/settings/ui-profile-default') });
export const useSetUiProfileDefault = () => {
  const qc = useQueryClient();
  return useMutation<UiProfileDefault, ApiError, { version: number; values: UiProfileDefaultValues; reason: string }>({
    mutationFn: ({ version, ...body }) => api.put('/settings/ui-profile-default', { version, body }), onSettled: () => void qc.invalidateQueries({ queryKey: ['ui-profile-default'] }),
  });
};
