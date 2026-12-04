import { useQuery } from '@tanstack/react-query';
import { api } from './client';
import type { DashboardQuery } from './dashboard';

/** SC-09 weekly throughput per milestone (migration 7207): sites that achieved each milestone in each week. Read only. */
export interface ThroughputWeek { week: string; partial: boolean; n: number }
export interface ThroughputSeries {
  milestone: string;
  milestone_name?: string | null;
  milestone_name_ar?: string | null;
  applicable: number;
  done: number;
  weeks: ThroughputWeek[];
}
export interface Throughput { ref_date: string; week_start: string; weeks: number; series: ThroughputSeries[] }

const clean = (q: DashboardQuery): Record<string, string> => Object.fromEntries(Object.entries(q).filter(([, v]) => !!v)) as Record<string, string>;

export const useDashboardThroughput = (q: DashboardQuery, weeks = 12) => {
  const query = { ...clean(q), weeks: String(weeks) };
  return useQuery({ queryKey: ['dashboard-throughput', query], staleTime: 30_000, queryFn: () => api.get<Throughput>('/dashboard/throughput', { query }) });
};
