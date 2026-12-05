import { useQuery } from '@tanstack/react-query';
import { api } from './client';
import type { components } from './schema';
import type { DbSizes } from './types';

export type Health = components['schemas']['Health'];

/** GET /health (no session, words only): the same answer an outside monitor gets. Read only. */
export const useHealth = () => useQuery({ queryKey: ['health'], queryFn: () => api.get<Health>('/health') });

/** GET /settings/system-health/db-sizes (System Admin only, read only): the database size and its 20 largest tables. */
export const useDbSizes = () => useQuery({ queryKey: ['db-sizes'], queryFn: () => api.get<DbSizes>('/settings/system-health/db-sizes'), staleTime: 60_000 });
