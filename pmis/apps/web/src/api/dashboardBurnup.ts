import { useQuery } from '@tanstack/react-query';
import { api } from './client';
import type { DashboardQuery } from './dashboard';

/** OV-10 baseline and actual by week with the forecast (migration 7204). Read only. */
export interface BurnupWeek { week: string; baseline: number; actual?: number | null; forecast?: number | null }
export interface BurnupSeries {
  milestone: string;
  milestone_name?: string | null;
  milestone_name_ar?: string | null;
  applicable: number;
  done: number;
  remaining: number;
  rate: number;
  ecd?: string | null;
  weeks: BurnupWeek[];
}
export interface Burnup { ref_date: string; week_start: string; rate_weeks: number; series: BurnupSeries[] }

const clean = (q: DashboardQuery): Record<string, string> => Object.fromEntries(Object.entries(q).filter(([, v]) => !!v)) as Record<string, string>;

export const useDashboardBurnup = (q: DashboardQuery, milestone?: string) => {
  const query = { ...clean(q), ...(milestone ? { milestone } : {}) };
  return useQuery({ queryKey: ['dashboard-burnup', query], staleTime: 30_000, queryFn: () => api.get<Burnup>('/dashboard/burnup', { query }) });
};
