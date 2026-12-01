import { useQuery } from '@tanstack/react-query';
import { api } from './client';
import type { components } from './schema';

/** WH-29 (contract 0.15.1515): the read-only "Recently removed" index of retired/inactive admin objects (System Admin or admin.settings delegate). */
export type RecentlyRemoved = components['schemas']['RecentlyRemoved'];
export type RemovedItem = RecentlyRemoved['items'][number];

export const useRecentlyRemoved = (enabled = true) =>
  useQuery({ queryKey: ['recently-removed'], enabled, staleTime: 30_000, queryFn: () => api.get<RecentlyRemoved>('/settings/recently-removed') });
