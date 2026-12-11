import { useQuery } from '@tanstack/react-query';
import { api } from './client';

/**
 * C5-11 (v2): the health badge in the site and company lists (R2-15b).
 * One aggregate call per page — never one request per row. A site's badge
 * is the dashboard rollup's own region score (M5-6); a company's badge is
 * its latest frozen monthly company score (K7). A site has no direction
 * here (C5-10's history does not exist on this branch); a company carries
 * the move against its previous frozen month.
 */
export type BatchHealthDirection = 'up' | 'down' | 'flat' | 'none';
export interface BatchHealthItem {
  id: string;
  has_score: boolean;
  score: number | null;
  band: 'green' | 'amber' | 'red' | null;
  previous_score: number | null;
  direction: BatchHealthDirection;
  delta: number | null;
  /** Sites: when the rollup figures were read. Companies: the frozen month (YYYY-MM). */
  computed_at?: string | null;
  period?: string | null;
  rank?: number | null;
  rank_of?: number | null;
}
export interface BatchHealthResponse {
  kind: 'site' | 'company';
  computed_at: string | null;
  items: BatchHealthItem[];
}

/** One call for the ids on screen; the page re-reads at most every 5 minutes (a page load, not live). */
export const useSiteHealthBatch = (kind: 'site' | 'company', ids: string[]) =>
  useQuery({
    queryKey: ['siteHealthBatch', kind, ids.join(',')],
    enabled: ids.length > 0,
    staleTime: 300_000,
    retry: false,
    queryFn: () => api.get<BatchHealthResponse>('/dashboard/site-health/batch', { query: { kind, ids: ids.join(',') } }),
  });
