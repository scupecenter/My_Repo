import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './client';
import type { DashboardQuery } from './dashboard';

import type { components } from './schema';
export type FlowSettings = components['schemas']['DashboardFlowSettings'];
export type FlowDuration = components['schemas']['FlowDuration'];
export type DashboardFlow = components['schemas']['DashboardFlow'];
export const useFlowSettings = () => useQuery({ queryKey: ['dashboard-flow-settings'], queryFn: () => api.get<FlowSettings>('/settings/dashboard/flow') });
export function useSetFlowSettings() {
  const qc = useQueryClient();
  return useMutation({ mutationFn: ({ version, body }: { version: number; body: Omit<FlowSettings, 'version'> & { reason: string } }) => api.put<FlowSettings>('/settings/dashboard/flow', { version, body }), onSuccess: () => { void qc.invalidateQueries({ queryKey: ['dashboard-flow-settings'] }); void qc.invalidateQueries({ queryKey: ['dashboard-flow'] }); } });
}
export function useDashboardFlow(q: DashboardQuery, enabled: boolean) {
  const query = Object.fromEntries(Object.entries(q).filter(([, v]) => v !== undefined && v !== '')) as Record<string, string>;
  return useQuery({ queryKey: ['dashboard-flow', query], enabled, staleTime: 30_000, queryFn: () => api.get<DashboardFlow>('/dashboard/flow', { query }) });
}
