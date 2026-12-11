import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';

/** Migration 10020 (L4-1): the record-lock switch and rules (Settings > Registers > Record locks). */
export type RecordLocksSettings = {
  enabled: boolean;
  excluded_kinds: string[];
  default_expiry_days: number | null;
  stale_review_days: number;
  notify_followers: boolean;
  who_may_lock: 'scope_admin' | 'sysadmin_only';
  version: number;
  updated_at: string | null;
  updated_by: string | null;
};

export type RecordLocksSettingsInput = {
  value: Partial<Omit<RecordLocksSettings, 'version' | 'updated_at' | 'updated_by'>>;
  reason: string;
  version: number | null;
};

export function useRecordLocksSettings() {
  return useQuery({
    queryKey: ['settings', 'record-locks'],
    queryFn: () => api.get<RecordLocksSettings>('/settings/record-locks'),
  });
}

export function useSaveRecordLocksSettings() {
  const qc = useQueryClient();
  return useMutation<RecordLocksSettings, ApiError, RecordLocksSettingsInput>({
    mutationFn: (body) => api.put('/settings/record-locks', { body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['settings', 'record-locks'] }); },
  });
}
