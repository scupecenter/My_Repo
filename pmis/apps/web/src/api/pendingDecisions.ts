import { useQuery } from '@tanstack/react-query';
import { api } from './client';
import type { components } from './schema';

/** U-02 step 1 (contract 0.15.4385): the requests waiting for the caller's decision, from every request table, in one list. Read only. */
export type PendingDecision = components['schemas']['PendingDecision'];
export type PendingDecisions = components['schemas']['PendingDecisions'];
export const usePendingDecisions = (kind?: string) =>
  useQuery({
    queryKey: ['pending-decisions', kind ?? ''],
    retry: false,
    staleTime: 15_000,
    queryFn: () => api.get<PendingDecisions>('/me/pending-decisions', { query: { ...(kind ? { kind } : {}), limit: 100 } }),
  });
