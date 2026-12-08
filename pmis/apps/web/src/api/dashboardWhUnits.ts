import { useQuery } from '@tanstack/react-query';
import { api } from './client';

/** PX-07 WH Complete Units (migration 7211): per need unit and group, Need, Dispatched, Remaining, Available, Shortfall. Project-wide, no filters. Read only. */
export interface WhUnitsItem {
  need_unit: string;
  need_group: string;
  sites: number;
  need: number;
  dispatched: number;
  remaining: number;
  available: number;
  shortfall: number;
  pending_sites: number;
}
export interface WhUnits { project_wide: boolean; items: WhUnitsItem[] }

export const useDashboardWhUnits = () => useQuery({ queryKey: ['dashboard-wh-units'], staleTime: 30_000, queryFn: () => api.get<WhUnits>('/dashboard/wh-units') });
