import { useQuery } from '@tanstack/react-query';
import { api } from './client';

/** DB-05 / PX-06 Exceptions and Alerts: Area, Indicator, Base, Count, % of Base, exceptions only, each with the screen behind its count. Read only. */
export interface ExceptionItem { key: string; area: string; indicator: string; base: number; count: number; pct: number | null; link: string }
export interface DashboardExceptions { rules: { expiry_days: number; aged_days: number }; items: ExceptionItem[] }

export const useDashboardExceptions = () => useQuery({ queryKey: ['dashboard-exceptions'], staleTime: 30_000, queryFn: () => api.get<DashboardExceptions>('/dashboard/exceptions') });
