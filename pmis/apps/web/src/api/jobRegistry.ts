import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from './client';

/** FR-8 (migration 1097): the scheduler registry — one row per named tick of the scheduler loop, toggled from Logs > Job runs. */
export type JobRegistryRow = { code: string; label_en: string; label_ar: string; cadence: string; is_active: boolean; updated_at: string | null; updated_by_name: string | null };
type RegistryDoor = { version: number; can_edit: boolean; engine?: boolean; items: JobRegistryRow[] };

export const useJobRegistry = () =>
  useQuery({ queryKey: ['job-registry'], queryFn: () => api.get<RegistryDoor>('/settings/job-registry') });

export function useSaveJobRegistry() {
  const qc = useQueryClient();
  return useMutation<RegistryDoor, ApiError, { version: number; jobs: { code: string; is_active: boolean }[]; reason: string }>({
    mutationFn: ({ version, jobs, reason }) => api.put<RegistryDoor>('/settings/job-registry', { version, body: { jobs, reason } }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['job-registry'] }); },
  });
}

/** ENG-25 (migration 3060): the shared job engine switch (default off). */
export function useSaveJobEngine() {
  const qc = useQueryClient();
  return useMutation<RegistryDoor, ApiError, { version: number; engine: boolean; reason: string }>({
    mutationFn: ({ version, engine, reason }) => api.put<RegistryDoor>('/settings/job-engine', { version, body: { engine, reason } }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['job-registry'] }); },
  });
}
