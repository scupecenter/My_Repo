import { useQuery } from '@tanstack/react-query';
import { api } from './client';

/** DB-10 SLA statistics per step, contractor and region: Count, Avg, median, P85, P90, max, Within Max %, Over Max, open over max, colour. Read only. */
export interface SlaStatRow {
  key: string; name_en: string; name_ar: string | null; count: number; avg: number | null; median: number | null; p85: number | null; p90: number | null; max: number | null;
  within: number; within_pct: number | null; over: number; open_over: number; colour: 'green' | 'amber' | 'red' | null;
}
export interface DashboardSla { rules: { green_from_pct: number; amber_from_pct: number }; steps: SlaStatRow[]; contractors: SlaStatRow[]; regions: SlaStatRow[] }

export const useDashboardSla = () => useQuery({ queryKey: ['dashboard-sla'], staleTime: 30_000, queryFn: () => api.get<DashboardSla>('/dashboard/sla') });
