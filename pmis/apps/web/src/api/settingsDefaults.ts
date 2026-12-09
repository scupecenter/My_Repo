import { useQuery } from '@tanstack/react-query';
import { api } from './client';

/** Contract 0.15.1391 (migration 1391): GET /settings/defaults, the shipped value of each saved setting and whether it was changed (read only, needs the Settings screen right). */
export interface SettingDefault { key: string; default: unknown; changed: boolean }
export const useSettingDefaults = (enabled = true) =>
  useQuery({ queryKey: ['settings-defaults'], enabled, staleTime: 60_000, retry: false, queryFn: () => api.get<{ items: SettingDefault[] }>('/settings/defaults').then((r) => r.items) });
