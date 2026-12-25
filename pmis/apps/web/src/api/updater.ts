import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';

/** On-Prem Pull Updater (items 118-123, migration 97031). System Admin only; the host service outside the API applies updates. */
interface UpdaterRun { id: string; kind: string; state: string; from_version: string | null; to_version: string; source: string; detail: string | null; created_at: string; finished_at: string | null }
interface UpdaterState {
  settings: Record<string, unknown>; report_token_set: boolean; runs: UpdaterRun[]; pending_events: number;
}
interface UpdaterSettingsInput {
  mode: 'off' | 'check_only' | 'manual_approve' | 'auto_in_window'; feed_url: string;
  maintenance_window: { days: number[]; start: string; end: string };
  require_backup: boolean; allow_airgapped_import: boolean; signing_public_key: string;
  report_token_hash?: string; channel?: string; auto_rollback?: boolean; health_url?: string; reason: string;
}
const KEY = ['updater-state'] as const;
export const useUpdaterState = () => useQuery({ queryKey: KEY, retry: false, queryFn: () => api.get<UpdaterState>('/settings/updater') });
export const useSaveUpdaterSettings = () => {
  const qc = useQueryClient();
  return useMutation<UpdaterState, ApiError, UpdaterSettingsInput>({
    mutationFn: (body) => api.put('/settings/updater', { body }),
    onSettled: () => void qc.invalidateQueries({ queryKey: KEY }),
  });
};
export const useApproveUpdate = () => {
  const qc = useQueryClient();
  return useMutation<UpdaterRun, ApiError, { version: string; reason: string; allow_downgrade_override?: boolean }>({
    mutationFn: (body) => api.post('/settings/updater/approve', { body }),
    onSettled: () => void qc.invalidateQueries({ queryKey: KEY }),
  });
};
export const useRotateHostToken = () => {
  const qc = useQueryClient();
  return useMutation<{ token: string; note: string }, ApiError, { reason: string }>({
    mutationFn: (body) => api.post('/settings/updater/host-token', { body }),
    onSettled: () => void qc.invalidateQueries({ queryKey: KEY }),
  });
};
export const useImportUpdateBundle = () => {
  const qc = useQueryClient();
  return useMutation<UpdaterRun, ApiError, { manifest: Record<string, unknown>; package_base64: string; reason: string }>({
    mutationFn: (body) => api.post('/settings/updater/import', { body }),
    onSettled: () => void qc.invalidateQueries({ queryKey: KEY }),
  });
};
