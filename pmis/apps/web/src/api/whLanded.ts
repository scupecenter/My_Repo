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
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['wh-landed'] }); void qc.invalidateQueries({ queryKey: ['wh-landed-view'] }); void qc.invalidateQueries({ queryKey: ['wh-valuation'] }); },
  });
};
export const useWhLandedView = (id: string | null) => useQuery({
  queryKey: ['wh-landed-view', id], enabled: id !== null, queryFn: () => api.get<WhLandedView>(`/warehouse/inbound/shipments/${id}/landed-cost`),
});
const refresh = (qc: ReturnType<typeof useQueryClient>) => { for (const k of ['wh-landed-view', 'wh-valuation', 'wh-landed-finance']) void qc.invalidateQueries({ queryKey: [k] }); };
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
export type WhValuation = { enabled: boolean; post_valuation: boolean; currency: string; total_value: number; items: { item_id: string; item_code: string; on_hand: number; base_unit_cost?: number; landed_unit_cost?: number; unit_cost?: number; value?: number; no_cost_lines?: number }[] };
export type WhLandedFinance = { enabled: boolean; currency: string; orders?: { order_id: string; costs_total: number; shipments: number; invoiced: number }[]; order_id?: string;
  boq?: { item_id: string; item_code?: string; contract_qty?: number; unit_price?: number; received_qty?: number; landed_unit_cost?: number; difference?: number }[];
  costs_by_kind?: { kind: string; amount: number }[]; costs_total?: number; costs_linked_to_invoice?: number; costs_not_linked?: number; invoices?: { entity_id: string; invoice_no?: string; amount?: number; linked_costs?: number }[] };
export const useWhValuation = (on: boolean) => useQuery({ queryKey: ['wh-valuation'], enabled: on, queryFn: () => api.get<WhValuation>('/warehouse/inbound/stock-valuation') });
export const useWhLandedFinance = (order: string | null, on: boolean) => useQuery({
  queryKey: ['wh-landed-finance', order], enabled: on, queryFn: () => api.get<WhLandedFinance>('/warehouse/inbound/landed-finance', { query: order ? { order_id: order } : {} }),
});
