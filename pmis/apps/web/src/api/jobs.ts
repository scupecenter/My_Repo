import { useQuery } from '@tanstack/react-query';
import { api } from './client';
import type { components } from './schema';

/** U-06 (contract 0.15.3925): background jobs of every kind in one list. `scope: 'all'` needs the log-read right; for anyone else the server returns own jobs only. */
export type MyJob = components['schemas']['MyJob'];
export const useMyJobs = (scope: 'mine' | 'all', kind?: string) =>
  useQuery({
    queryKey: ['my-jobs', scope, kind ?? ''],
    retry: false,
    staleTime: 10_000,
    queryFn: () => api.get<{ items: MyJob[] }>('/me/jobs', { query: { scope, ...(kind ? { kind } : {}), limit: 100 } }).then((r) => r.items),
  });
