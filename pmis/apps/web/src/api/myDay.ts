import { useQuery } from '@tanstack/react-query';
import { api } from './client';
import type { components } from './schema';

/** 0.15.850 (N-076): the four counts of the "My day" strip on Home. */
export type MyDay = components['schemas']['MyDay'];
export const useMyDay = (enabled = true) => useQuery({ queryKey: ['my-day'], enabled, staleTime: 30_000, retry: false, queryFn: () => api.get<MyDay>('/me/day') });
