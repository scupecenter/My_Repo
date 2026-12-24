import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from './client';

/** On-prem pull updater (99967): settings, queued host commands and run history. */
export interface UpdaterSettings {
  mode: 'off' | 'check_only' | 'manual' | 'auto';
  feed_url: string;
  maintenance_window: { enabled: boolean; days: number[]; start: string; end: string; timezone: string };
  require_backup: boolean;
  airgapped: boolean;
  channel: 'stable' | 'beta';
  auto_rollback: boolean;
  health_url: string;
}
export interface UpdaterState {
  settings: UpdaterSettings;
  can_edit: boolean;
  host_token_set: boolean;
  commands: { id: string; kind: string; status: string; reason: string; created_at: string; finished_at: string | null }[];
  runs: { id: string; version: string | null; status: string; backup_dir: string | null; created_at: string }[];
}

export const useUpdater = () => useQuery({ queryKey: ['updater'], queryFn: () => api.get<UpdaterState>('/settings/updater') });

function useUpdaterMutation<TBody, TOut = unknown>(fn: (b: TBody) => Promise<TOut>) {
  const qc = useQueryClient();
  return useMutation<TOut, ApiError, TBody>({
    mutationFn: fn,
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['updater'] }); },
  });
}
export const useSaveUpdater = () =>
  useUpdaterMutation<{ reason: string; settings: Partial<UpdaterSettings> }, UpdaterState>(
    (b) => api.put('/settings/updater/settings', { body: b }));
export const useUpdaterCommand = () =>
  useUpdaterMutation<{ reason: string; kind: 'check' | 'apply' | 'import'; file?: string }>(
    (b) => api.post('/settings/updater/commands', { body: b }));
export const useRotateUpdaterToken = () =>
  useUpdaterMutation<{ reason: string }, { token: string; note: string }>(
    (b) => api.post('/settings/updater/host-token', { body: b }));
