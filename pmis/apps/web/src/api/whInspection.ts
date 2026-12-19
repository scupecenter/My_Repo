import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from './client';
import type { components } from './schema';

type S = components['schemas'];
// Warehouse quality inspection on receipt (contract 0.15.3430)
export type WhInspectionState = S['WhInspectionState'];
export type WhInspectionQueue = S['WhInspectionQueue'];
export type WhInspectInput = S['WhInspectInput'];
export const useWhInspection = () => useQuery({ queryKey: ['wh-inspection'], queryFn: () => api.get<WhInspectionState>('/warehouse/inbound/inspection-settings') });
export const useSetWhInspection = () => {
  const qc = useQueryClient();
  return useMutation<WhInspectionState, ApiError, { version: number } & Omit<S['WhInspectionInput'], never>>({
    mutationFn: ({ version, ...body }) => api.put('/warehouse/inbound/inspection-settings', { version, body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['wh-inspection'] }); },
  });
};
export const useWhInspections = (status: string) => useQuery({ queryKey: ['wh-inspections', status], queryFn: () => api.get<WhInspectionQueue>('/warehouse/inbound/inspections', { query: status ? { status } : {} }) });
export const useInspectWhLine = () => {
  const qc = useQueryClient();
  return useMutation<S['WhInspectResult'], ApiError, { lineId: string } & WhInspectInput>({
    mutationFn: ({ lineId, ...body }) => api.post(`/warehouse/inbound/inspections/${lineId}`, { body }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['wh-inspections'] }); void qc.invalidateQueries({ queryKey: ['wh-movements'] }); },
  });
};
