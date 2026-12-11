import { useQuery } from '@tanstack/react-query';
import { api } from './client';
import type { components } from './schema';

/** M5-6 (v2, contract 0.15.1310): the one health endpoint, GET /dashboard/health. */
export type DashboardHealthRollup = components['schemas']['DashboardHealthRollup'];

/**
 * The dashboard rollup's own health computation, served by the one endpoint.
 * The site chip, the project chip, the portfolio rollup and the dashboard
 * card all read this same number with the same bands. The server runs the
 * same GET /dashboard rollup for it (same figures, same rights and region
 * scope), so a chip can never show a different number from the card.
 */
export const useDashboardHealth = (enabled = true) =>
  useQuery({
    queryKey: ['dashboard-health'],
    enabled,
    staleTime: 30_000,
    retry: false,
    queryFn: () => api.get<DashboardHealthRollup>('/dashboard/health'),
  });
