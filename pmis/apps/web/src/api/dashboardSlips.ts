import { useQuery } from '@tanstack/react-query';
import { api } from './client';
import type { DashboardQuery } from './dashboard';

/** SC-18 biggest slips (migration 7202): milestones achieved after their baseline or still open past it, largest first. Read only. */
export interface SlipItem {
  site_id: string;
  site_code: string;
  site_name?: string | null;
  site_name_ar?: string | null;
  region_id: number;
  region_name?: string;
  region_name_ar?: string | null;
  milestone: string;
  milestone_name?: string | null;
  milestone_name_ar?: string | null;
  baseline: string;
  actual: string | null;
  slip_days: number;
}
export interface Slips { ref_date: string; limit: number; total: number; items: SlipItem[] }

const clean = (q: DashboardQuery): Record<string, string> => Object.fromEntries(Object.entries(q).filter(([, v]) => !!v)) as Record<string, string>;

export const useDashboardSlips = (q: DashboardQuery, limit = 20) => {
  const query = { ...clean(q), limit: String(limit) };
  return useQuery({ queryKey: ['dashboard-slips', query], staleTime: 30_000, queryFn: () => api.get<Slips>('/dashboard/slips', { query }) });
};
