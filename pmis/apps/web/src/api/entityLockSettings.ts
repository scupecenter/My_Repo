import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';

/** Migration 7251 (ENG-10): the switches for locks of sites and documents (off by default). System Admin only. */
export type EntityLockSetting = {
  enabled: boolean;
  version: number;
  updated_at: string | null;
  updated_by: { id: string; display_name: string; employee_id: string | null } | null;
};
export type EntityLockSettings = { site: EntityLockSetting; document: EntityLockSetting };

export const useEntityLockSettings = () => useQuery({ queryKey: ['entityLockSettings'], queryFn: () => api.get<EntityLockSettings>('/settings/entity-locks') });

export function useSetEntityLockSetting(kind: 'site' | 'document') {
  const qc = useQueryClient();
  return useMutation<EntityLockSetting, ApiError, { version: number; body: { enabled: boolean; reason: string } }>({
    mutationFn: ({ version, body }) => api.put(`/settings/entity-locks/${kind}`, { version, body }),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ['entityLockSettings'] });
      void qc.invalidateQueries({ queryKey: ['entity-locks'] });
    },
  });
}
