import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './client';

/**
 * GAP2-18 (migration 8931): record retention, prepare-only. Rules per register, dry-run counts,
 * backup check and typed confirmation. The system never deletes; confirmation marks a run prepared.
 */
export interface RetentionSettings {
  config: { enabled: boolean };
  version: number;
  can_edit: boolean;
  updated_at: string | null;
}
export interface RetentionRule {
  id: string;
  register_key: string;
  retain_days: number;
  name_en: string;
  name_ar: string;
  active: boolean;
  updated_at: string;
}
export interface RetentionCount {
  register_key: string;
  retain_days: number;
  matched: number;
  oldest_updated_at: string | null;
}
export interface RetentionRun {
  id: string;
  status: 'computed' | 'confirmed';
  counts: RetentionCount[];
  backup: { ok: boolean; max_age_hours: number; last_success: { at: string } | null };
  note: string | null;
  created_at: string;
  confirmed_at: string | null;
}

const KEY = ['retention'] as const;

export const useRetentionSettings = () => useQuery({
  queryKey: [...KEY, 'settings'], retry: false,
  queryFn: () => api.get<RetentionSettings>('/retention/settings'),
});
export const useRetentionRules = (enabled: boolean) => useQuery({
  queryKey: [...KEY, 'rules'], retry: false, enabled,
  queryFn: () => api.get<RetentionRule[]>('/retention/rules'),
});
export const useRetentionRuns = (enabled: boolean) => useQuery({
  queryKey: [...KEY, 'runs'], retry: false, enabled,
  queryFn: () => api.get<RetentionRun[]>('/retention/runs'),
});

export function useSaveRetentionSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { enabled: boolean; reason: string; version: number }) =>
      api.put<RetentionSettings>('/retention/settings', {
        body: { enabled: input.enabled, reason: input.reason }, version: input.version,
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: KEY }),
  });
}
export function useSaveRetentionRule() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { register_key: string; retain_days: number; name_en: string; name_ar: string; active?: boolean; reason?: string }) =>
      api.post<RetentionRule>('/retention/rules', { body: input }),
    onSuccess: () => qc.invalidateQueries({ queryKey: KEY }),
  });
}
export function useRetentionDryRun() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { reason: string; note?: string }) =>
      api.post<RetentionRun>('/retention/dry-run', { body: input }),
    onSuccess: () => qc.invalidateQueries({ queryKey: KEY }),
  });
}
export function useRetentionConfirm() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { run_id: string; confirm_text: string; reason: string }) =>
      api.post<RetentionRun>('/retention/confirm', { body: input }),
    onSuccess: () => qc.invalidateQueries({ queryKey: KEY }),
  });
}
