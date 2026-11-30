import { useQuery } from '@tanstack/react-query';
import { api } from './client';
import type { components } from './schema';

export type Health = components['schemas']['Health'];

/** GET /health (no session, words only): the same answer an outside monitor gets. Read only. */
export const useHealth = () => useQuery({ queryKey: ['health'], queryFn: () => api.get<Health>('/health') });
