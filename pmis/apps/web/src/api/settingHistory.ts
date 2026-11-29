import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from './client';
import type { SettingHistory, SettingHistorySettings } from './types';

/** 0.15.940 (migration 0940, SL-4): the history of one setting, and the switches of the history. */
export const useSettingHistorySettings = () => useQuery({ queryKey: ['setting-history-settings'], queryFn: () => api.get<SettingHistorySettings>('/settings/setting-history'), staleTime: 60_000 });
export const useSetSettingHistorySettings = () => {
  const qc = useQueryClient();
  return useMutation<SettingHistorySettings, ApiError, { version: number; enabled: boolean; restore: boolean; rows: number; reason: string }>({
    mutationFn: ({ version, ...body }) => api.put('/settings/setting-history', { version, body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['setting-history-settings'] }); void qc.invalidateQueries({ queryKey: ['setting-history'] }); },
  });
};
export const useSettingHistory = (key: string | undefined, enabled: boolean) =>
  useQuery({ queryKey: ['setting-history', key], enabled: enabled && !!key, queryFn: () => api.get<SettingHistory>('/settings/history', { query: { key } }) });

/** A restore is the setting's own save: read it now (its version), send the old value with a reason. The caller names the path. */
export const useRestoreSetting = () => {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, { path: string; body: (current: Record<string, unknown>) => Record<string, unknown>; reason: string }>({
    mutationFn: async ({ path, body, reason }) => {
      const cur = await api.get<Record<string, unknown>>(path);
      return api.put(path, { version: Number(cur.version), body: { ...body(cur), reason } });
    },
    onSettled: () => void qc.invalidateQueries(),
  });
};
