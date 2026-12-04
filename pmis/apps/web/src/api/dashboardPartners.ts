import { useQuery } from '@tanstack/react-query';
import { api } from './client';
import type { DashboardQuery } from './dashboard';

/** SC-26 and SC-27 partner scorecard (migration 7213): per contractor (CW) or vendor (TE). Read only. */
export interface PartnerMilestone { code: string; name?: string | null; name_ar?: string | null; done: number; applicable: number; planned: number }
export interface PartnerItem {
  party_id: string;
  name: string;
  stream: 'CW' | 'TE';
  sites: number;
  prime_done: number;
  prime_applicable: number;
  sub_done: number;
  sub_applicable: number;
  median_cw_wd?: number | null;
  median_mos_onair_wd?: number | null;
  snags_pct?: number | null;
  done: number;
  applicable: number;
  progress_pct?: number | null;
  on_time_pct?: number | null;
  open_work: number;
  behind_baseline: number;
  open_issues?: number | null;
  milestones: PartnerMilestone[];
}
export interface Partners { ref_date: string; items: PartnerItem[] }

const clean = (q: DashboardQuery): Record<string, string> => Object.fromEntries(Object.entries(q).filter(([, v]) => !!v)) as Record<string, string>;

export const useDashboardPartners = (q: DashboardQuery) => {
  const query = clean(q);
  return useQuery({ queryKey: ['dashboard-partners', query], staleTime: 30_000, queryFn: () => api.get<Partners>('/dashboard/partners', { query }) });
};
