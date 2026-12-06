import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from './client';
import type { components } from './schema';

type S = components['schemas'];
// Warehouse discrepancy reason codes (contract 0.15.3470)
export type WhDiscrepancyState = S['WhDiscrepancyState'];
export type WhDiscrepancyReport = S['WhDiscrepancyReport'];
export const useWhDiscrepancySettings = () => useQuery({ queryKey: ['wh-disc-settings'], queryFn: () => api.get<WhDiscrepancyState>('/warehouse/inbound/discrepancy-settings') });
export const useSetWhDiscrepancySettings = () => {
  const qc = useQueryClient();
  return useMutation<WhDiscrepancyState, ApiError, { version: number } & S['WhDiscrepancyInput']>({
    mutationFn: ({ version, ...body }) => api.put('/warehouse/inbound/discrepancy-settings', { version, body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['wh-disc-settings'] }); },
  });
};
export const useWhDiscrepancies = (status: string) => useQuery({ queryKey: ['wh-discrepancies', status], queryFn: () => api.get<WhDiscrepancyReport>('/warehouse/inbound/discrepancies', { query: status ? { status } : {} }) });
export const useWhDiscrepancySuggest = (shipmentNo: string) => useQuery({ queryKey: ['wh-disc-suggest', shipmentNo], enabled: shipmentNo.trim() !== '',
  queryFn: () => api.get<S['WhDiscrepancySuggest']>('/warehouse/inbound/discrepancy-suggest', { query: { shipment_no: shipmentNo } }) });
export const useSaveWhDiscrepancy = () => {
  const qc = useQueryClient();
  return useMutation<S['WhDiscrepancyRow'], ApiError, { id?: string } & S['WhDiscrepancySaveInput']>({
    mutationFn: ({ id, ...body }) => (id ? api.put<S['WhDiscrepancyRow']>(`/warehouse/inbound/discrepancies/${id}`, { body }) : api.post<S['WhDiscrepancyRow']>('/warehouse/inbound/discrepancies', { body })),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['wh-discrepancies'] }); },
  });
};
