import { useQuery } from '@tanstack/react-query';
import { api } from './client';
import type { components } from './schema';

export type EnvSettings = components['schemas']['EnvSettings'];
export type EnvSetting = components['schemas']['EnvSetting'];

/** GET /settings/env (System Admin, read only): every environment setting, set or not set, never a value. */
export const useEnvSettings = () => useQuery({ queryKey: ['env-settings'], queryFn: () => api.get<EnvSettings>('/settings/env') });
