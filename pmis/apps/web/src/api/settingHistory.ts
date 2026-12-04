import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from './client';
import type { SettingHistory, SettingHistorySettings } from './types';
import { effectiveCurrent, RESTORE_METHOD, RESTORE_READ_PATH } from '@/lib/settingHistory';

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

/**
 * A restore is the setting's own save: read it now (its version), send the old value with a reason. The caller names the path and the key.
 * The read is the save's own GET, or RESTORE_READ_PATH where the GET lives elsewhere; the write is a PUT, or a POST for RESTORE_METHOD.
 * No If-Match is sent when the read carries no version: those saves (the waiver, the reminder days, the pipeline variant) take none, and a
 * header of "NaN" would be a 412 on the ones that do check it.
 */
export const useRestoreSetting = () => {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, { key?: string; path: string; body: (current: Record<string, unknown>) => Record<string, unknown>; reason: string }>({
    mutationFn: async ({ key, path, body, reason }) => {
      const raw = await api.get<Record<string, unknown>>((key && RESTORE_READ_PATH[key]) ?? path);
      const cur = key ? effectiveCurrent(key, raw) : raw;
      const version = Number(cur.version);
      const payload = { ...body(raw), reason };
      if (key && RESTORE_METHOD[key] === 'POST') return api.post(path, { body: payload });
      return Number.isFinite(version) ? api.put(path, { version, body: payload }) : api.put(path, { body: payload });
    },
    onSettled: () => void qc.invalidateQueries(),
  });
};
