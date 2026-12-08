import { useQuery } from '@tanstack/react-query';
import { api } from './client';
import type { DashboardQuery } from './dashboard';

/** SC-21 where sites wait (migration 7209): per next milestone, the sites waiting, in work, blocked, old, behind baseline and with open issues. Read only. */
export interface WaitingItem {
  milestone: string;
  milestone_name?: string | null;
  milestone_name_ar?: string | null;
  sites: number;
  waiting: number;
  in_work: number;
  blocked: number;
  older_30: number;
  behind_baseline: number;
  open_issues?: number | null;
  gate_name?: string | null;
  gate_name_ar?: string | null;
}
export interface Waiting { ref_date: string; age_days: number; items: WaitingItem[] }

const clean = (q: DashboardQuery): Record<string, string> => Object.fromEntries(Object.entries(q).filter(([, v]) => !!v)) as Record<string, string>;

export const useDashboardWaiting = (q: DashboardQuery) => {
  const query = clean(q);
  return useQuery({ queryKey: ['dashboard-waiting', query], staleTime: 30_000, queryFn: () => api.get<Waiting>('/dashboard/waiting', { query }) });
};
