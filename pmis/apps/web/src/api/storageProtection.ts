import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './client';

/** File protection item 9: signed download links + retention/auto-delete (setting storage.protection). */
export interface StorageProtection {
  download_link_ttl_minutes: number;
  download_link_one_time: boolean;
  auto_delete_enabled: boolean;
  retention_days: number;
  purge_batch: number;
  version: number;
  updated_at: string | null;
  updated_by: { id: string; display_name: string } | null;
}

export const useStorageProtection = () =>
  useQuery({ queryKey: ['storageProtection'], queryFn: () => api.get<StorageProtection>('/settings/storage-protection') });

export function useSaveStorageProtection() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ version, body }: { version: number; body: Record<string, unknown> }) =>
      api.put<StorageProtection>('/settings/storage-protection', { version, body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['storageProtection'] }); },
  });
}
