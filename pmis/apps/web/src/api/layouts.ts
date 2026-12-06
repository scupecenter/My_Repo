import { useQuery } from '@tanstack/react-query';
import { api } from './client';
import type { components } from './schema';

/** FR-12 slice 3 (contract 0.15.1171): the person's table layout per screen, kept on the server so it follows them to another device. */
export type ScreenLayout = components['schemas']['ScreenLayout'];
export type StoredScreenLayouts = Record<string, { layout: ScreenLayout; updated_at: string }>;

export const SCREEN_KEY = /^[a-z][a-z0-9_-]{1,80}$/;
/** Only screens the server accepts are kept there; an odd key stays in this browser alone. */
export const canKeepOnServer = (screen: string) => SCREEN_KEY.test(screen);

export const useScreenLayouts = (enabled: boolean) =>
  useQuery({ queryKey: ['screen-layouts'], enabled, staleTime: 300_000, retry: false,
    queryFn: async () => (await api.get<{ screens: StoredScreenLayouts }>('/me/screen-layouts')).screens });

export const putScreenLayout = (screen: string, layout: ScreenLayout) => api.put<unknown>(`/me/screen-layouts/${screen}`, { body: { layout } });
export const resetScreenLayout = (screen: string) => api.del<unknown>(`/me/screen-layouts/${screen}`);
