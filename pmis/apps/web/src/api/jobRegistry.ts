import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from './client';

/** FR-8 (migration 1097): the scheduler registry — one row per named tick of the scheduler loop, toggled from Logs > Job runs. */
type JobRegistryRow = { code: string; label_en: string; label_ar: string; cadence: string; is_active: boolean; updated_at: string | null; updated_by_name: string | null };
type RegistryDoor = { version: number; can_edit: boolean; items: JobRegistryRow[] };

export const useJobRegistry = () =>
  useQuery({ queryKey: ['job-registry'], queryFn: () => api.get<RegistryDoor>('/settings/job-registry') });

export function useSaveJobRegistry() {
  const qc = useQueryClient();
  return useMutation<RegistryDoor, ApiError, { version: number; jobs: { code: string; is_active: boolean }[]; reason: string }>({
    mutationFn: ({ version, jobs, reason }) => api.put<RegistryDoor>('/settings/job-registry', { version, body: { jobs, reason } }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['job-registry'] }); },
  });
}

/** 99995: the four fail-closed loops — prerequisites, activation test, guarded activation. */
type LoopActivationCheck = { key: string; ok: boolean };
type LoopActivationItem = {
  code: string; label_en: string; label_ar: string; cadence: string; is_active: boolean;
  checks: LoopActivationCheck[]; missing: string[];
  last_test: { ok: boolean; tested_at: string; tested_by_name: string | null } | null;
  can_activate: boolean;
};
type LoopActivationDoor = { version: number; can_edit: boolean; items: LoopActivationItem[]; tested?: { code: string; ok: boolean } };

export const useLoopActivation = () =>
  useQuery({ queryKey: ['loop-activation'], queryFn: () => api.get<LoopActivationDoor>('/settings/loop-activation') });

export function useTestLoopActivation() {
  const qc = useQueryClient();
  return useMutation<LoopActivationDoor, ApiError, { code: string; reason: string }>({
    mutationFn: ({ code, reason }) => api.post<LoopActivationDoor>(`/settings/loop-activation/${code}/tests`, { body: { reason } }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['loop-activation'] }); },
  });
}

export function useSetLoopActivation() {
  const qc = useQueryClient();
  return useMutation<LoopActivationDoor, ApiError, { code: string; version: number; is_active: boolean; reason: string }>({
    mutationFn: ({ code, version, is_active, reason }) => api.put<LoopActivationDoor>(`/settings/loop-activation/${code}`, { version, body: { is_active, reason } }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['loop-activation'] });
      void qc.invalidateQueries({ queryKey: ['job-registry'] });
    },
  });
}
