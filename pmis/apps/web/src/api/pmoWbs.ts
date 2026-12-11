import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from './client';
import type { components } from './schema';

/** PMO-06 (migration 9648, contract 0.15.9648): the hierarchical WBS with what-if and resource-levelled scheduling. */
type S = components['schemas'];
export type PmoWbsTree = S['PmoWbsTree'];
export type PmoWbsNode = S['PmoWbsNode'];
export type PmoWbsDependency = S['PmoWbsDependency'];
export type PmoWbsCpm = S['PmoWbsCpm'];
export type PmoWbsSimulateResult = S['PmoWbsSimulateResult'];
export type PmoWbsLevel = S['PmoWbsLevel'];
export type PmoWbsAdjustment = S['PmoWbsAdjustment'];
export type PmoWbsNodeWrite = S['PmoWbsNodeWrite'];
export type PmoWbsDependencyWrite = S['PmoWbsDependencyWrite'];

export const usePmoWbsTree = (siteId: string) =>
  useQuery({ queryKey: ['pmo-wbs-tree', siteId], enabled: !!siteId, queryFn: () => api.get<PmoWbsTree>(`/pmo-wbs/${siteId}/wbs`) });

export const usePmoWbsCpm = (siteId: string, baselineVersion?: string) =>
  useQuery({
    queryKey: ['pmo-wbs-cpm', siteId, baselineVersion ?? ''],
    enabled: !!siteId,
    queryFn: () => api.get<PmoWbsCpm>(`/pmo-wbs/${siteId}/cpm`, { query: { baseline_version: baselineVersion || undefined } }),
  });

function useRefresh(siteId: string) {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: ['pmo-wbs-tree', siteId] });
    void qc.invalidateQueries({ queryKey: ['pmo-wbs-cpm', siteId] });
  };
}

export function useSavePmoWbsNode(siteId: string) {
  const refresh = useRefresh(siteId);
  return useMutation<{ id: string; version: number; level: number }, ApiError, { id?: string; body: PmoWbsNodeWrite }>({
    mutationFn: ({ id, body }) => (id ? api.put(`/pmo-wbs/${siteId}/wbs/nodes/${id}`, { body }) : api.post(`/pmo-wbs/${siteId}/wbs/nodes`, { body })),
    onSettled: refresh,
  });
}

export function useHidePmoWbsNode(siteId: string) {
  const refresh = useRefresh(siteId);
  return useMutation<void, ApiError, string>({
    mutationFn: (id) => api.del<void>(`/pmo-wbs/${siteId}/wbs/nodes/${id}`),
    onSettled: refresh,
  });
}

export function useSavePmoWbsDependency(siteId: string) {
  const refresh = useRefresh(siteId);
  return useMutation<{ id: string; version: number }, ApiError, PmoWbsDependencyWrite>({
    mutationFn: (body) => api.post(`/pmo-wbs/${siteId}/wbs/dependencies`, { body }),
    onSettled: refresh,
  });
}

export function useHidePmoWbsDependency(siteId: string) {
  const refresh = useRefresh(siteId);
  return useMutation<void, ApiError, string>({
    mutationFn: (id) => api.del<void>(`/pmo-wbs/${siteId}/wbs/dependencies/${id}`),
    onSettled: refresh,
  });
}

export function usePmoWbsSimulate(siteId: string) {
  return useMutation<PmoWbsSimulateResult, ApiError, { baseline_version_id?: string | null; scenario_id?: string | null; adjustments: PmoWbsAdjustment[] }>({
    mutationFn: (body) => api.post<PmoWbsSimulateResult>(`/pmo-wbs/${siteId}/simulate`, { body }),
  });
}

export function usePmoWbsLevel(siteId: string) {
  return useMutation<PmoWbsLevel, ApiError, { baseline_version_id?: string | null; horizon_weeks?: number }>({
    mutationFn: (body) => api.post<PmoWbsLevel>(`/pmo-wbs/${siteId}/level`, { body }),
  });
}
