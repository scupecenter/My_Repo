import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './client';
import type { components } from './schema';

/** WH-29 (contract 0.15.1515, switch 0.15.1603): the read-only "Recently removed" index of retired/inactive admin objects, OFF by default. */
export type RecentlyRemoved = components['schemas']['RecentlyRemoved'];
export type RemovedItem = RecentlyRemoved['items'][number];

export const useRecentlyRemoved = (enabled = true) =>
  useQuery({ queryKey: ['recently-removed'], enabled, staleTime: 30_000, queryFn: () => api.get<RecentlyRemoved>('/settings/recently-removed') });

export const useSetRecentlyRemoved = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (b: { enabled: boolean; version: number; reason: string }) =>
      api.put<RecentlyRemoved>('/settings/recently-removed', { body: { enabled: b.enabled, reason: b.reason }, version: b.version }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['recently-removed'] }),
  });
};
