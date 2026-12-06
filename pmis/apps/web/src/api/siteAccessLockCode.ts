import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';

/** Migration 8101: Site Access lock-code ciphertext. The plaintext never reaches the server. */
export interface LockCodeState {
  record_id: string;
  present: boolean;
  ciphertext?: string;
  key_version?: number;
  created_at?: string;
  rotated_at?: string | null;
}
export interface LockCodesSetting {
  enabled: boolean;
  max_ciphertext_chars: number;
  version: number;
  updated_at?: string;
  updated_by?: { id: string; display_name: string; employee_id: string | null };
}

export function useSetLockCode(recordId: string) {
  return useMutation<LockCodeState, ApiError, { ciphertext: string; key_version: number; reason: string }>({
    mutationFn: (body) => api.put<LockCodeState>(`/registers/site_access/records/${recordId}/lock-code`, { body }),
  });
}
export function useRevealLockCode(recordId: string) {
  return useMutation<LockCodeState, ApiError, { reason: string }>({
    mutationFn: (body) => api.post<LockCodeState>(`/registers/site_access/records/${recordId}/lock-code/reveal`, { body }),
  });
}
export const useLockCodesSetting = () =>
  useQuery({ queryKey: ['site-access-lock-codes'], retry: false, queryFn: () => api.get<LockCodesSetting>('/settings/site-access-lock-codes') });
export function useSaveLockCodesSetting() {
  const qc = useQueryClient();
  return useMutation<LockCodesSetting, ApiError, { enabled: boolean; max_ciphertext_chars: number; version: number; reason: string }>({
    mutationFn: ({ version, ...body }) => api.put<LockCodesSetting>('/settings/site-access-lock-codes', { version, body }),
    onSuccess: (r) => qc.setQueryData(['site-access-lock-codes'], r),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['site-access-lock-codes'] }),
  });
}
