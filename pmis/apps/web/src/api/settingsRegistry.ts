import { useQuery } from '@tanstack/react-query';
import { api } from './client';
import type { components } from './schema';

/** FR-8 (migration 1097): the read-only catalogue of every settings key (GET /settings/registry). */
export type SettingsRegistryItem = components['schemas']['SettingsRegistry']['items'][number];

export const useSettingsRegistry = (enabled = true) =>
  useQuery({ queryKey: ['settings-registry'], enabled, retry: false, queryFn: () => api.get<components['schemas']['SettingsRegistry']>('/settings/registry') });
