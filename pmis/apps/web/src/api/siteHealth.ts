import { useQuery } from '@tanstack/react-query';
import { api } from './client';
import type { components } from './schema';

/** C5-10 (v2): health badge intelligence — the trend and history behind the badge. */
export type SiteHealthTrend = components['schemas']['SiteHealthTrend'];
export type SiteHealthHistory = components['schemas']['SiteHealthHistory'];
export type ProjectHealthTrend = components['schemas']['ProjectHealthTrend'];
export type ProjectHealthHistory = components['schemas']['ProjectHealthHistory'];
export type RegionHealthTrends = components['schemas']['RegionHealthTrends'];

/**
 * The trend of a site: the score of the site's region from the one endpoint
 * (GET /dashboard/health), the move against the previous day, and the last
 * computed time. Reading it records today's snapshot on the server, so the
 * history grows by one row a day, never by one row per read.
 */
export const useSiteHealthTrend = (siteId: string | null, enabled = true) =>
  useQuery({
    queryKey: ['site-health-trend', siteId],
    enabled: enabled && !!siteId,
    staleTime: 30_000,
    retry: false,
    queryFn: () => api.get<SiteHealthTrend>(`/dashboard/site-health/${siteId}/trend`),
  });

/** The daily history of a site, newest first. */
export const useSiteHealthHistory = (siteId: string | null, enabled = true) =>
  useQuery({
    queryKey: ['site-health-history', siteId],
    enabled: enabled && !!siteId,
    staleTime: 30_000,
    retry: false,
    queryFn: () => api.get<SiteHealthHistory>(`/dashboard/site-health/${siteId}/history`),
  });

/** The trend of the project rollup: the rollup score itself and its move. */
export const useProjectHealthTrend = (enabled = true) =>
  useQuery({
    queryKey: ['project-health-trend'],
    enabled,
    staleTime: 30_000,
    retry: false,
    queryFn: () => api.get<ProjectHealthTrend>('/dashboard/project-health/trend'),
  });

/** The daily history of the project rollup, newest first. */
export const useProjectHealthHistory = (enabled = true) =>
  useQuery({
    queryKey: ['project-health-history'],
    enabled,
    staleTime: 30_000,
    retry: false,
    queryFn: () => api.get<ProjectHealthHistory>('/dashboard/project-health/history'),
  });

/**
 * The trend of several regions in one call (the portfolio rollup arrows):
 * one rollup read on the server, one row per region asked. The caller passes
 * only the regions on screen.
 */
export const useRegionHealthTrends = (ids: number[], enabled = true) =>
  useQuery({
    queryKey: ['region-health-trends', ids.join(',')],
    enabled: enabled && ids.length > 0,
    staleTime: 30_000,
    retry: false,
    queryFn: () =>
      api.get<RegionHealthTrends>('/dashboard/site-health/regions-trend', { query: { ids: ids.join(',') } }),
  });
