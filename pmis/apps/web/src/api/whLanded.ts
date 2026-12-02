import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from './client';
import type { components } from './schema';

type S = components['schemas'];
// Warehouse landed cost (contract 0.15.3580)
export type WhLandedState = S['WhLandedState'];
export type WhLandedInput = S['WhLandedInput'];
export type WhLandedView = S['WhLandedView'];
export type WhCostItem = { kind: string; amount: number; invoice_entity_id?: string | null; note?: string | null; incurred_on?: string | null };
export const useWhLanded = () => useQuery({ queryKey: ['wh-landed'], queryFn: () => api.get<WhLandedState>('/warehouse/inbound/landed-cost-settings') });
export const useSetWhLanded = () => {
  const qc = useQueryClient();
  return useMutation<WhLandedState, ApiError, { version: number } & WhLandedInput>({
    mutationFn: ({ version, ...body }) => api.put('/warehouse/inbound/landed-cost-settings', { version, body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['wh-landed'] }); void qc.invalidateQueries({ queryKey: ['wh-landed-view'] }); },
  });
};
export const useWhLandedView = (id: string | null) => useQuery({
  queryKey: ['wh-landed-view', id], enabled: id !== null, queryFn: () => api.get<WhLandedView>(`/warehouse/inbound/shipments/${id}/landed-cost`),
});
const refresh = (qc: ReturnType<typeof useQueryClient>) => { void qc.invalidateQueries({ queryKey: ['wh-landed-view'] }); };
export const useSaveWhCosts = (id: string) => {
  const qc = useQueryClient();
  return useMutation<WhLandedView, ApiError, { items: WhCostItem[]; reason: string }>({
    mutationFn: (body) => api.put(`/warehouse/inbound/shipments/${id}/costs`, { body }), onSettled: () => refresh(qc),
  });
};
export const useRecomputeWhLanded = (id: string) => {
  const qc = useQueryClient();
  return useMutation<WhLandedView, ApiError, { reason: string }>({
    mutationFn: (body) => api.post(`/warehouse/inbound/shipments/${id}/costs/recompute`, { body }), onSettled: () => refresh(qc),
  });
};
export const useSetWhLandedOverride = () => {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, { lineId: string; landed_unit_cost: number | null; reason: string }>({
    mutationFn: ({ lineId, ...body }) => api.put(`/warehouse/inbound/lines/${lineId}/landed-override`, { body }), onSettled: () => refresh(qc),
  });
};
