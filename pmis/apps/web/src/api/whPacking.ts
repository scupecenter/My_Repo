import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from './client';
import type { components } from './schema';

type S = components['schemas'];
// Warehouse inbound chain P2 + P3 (contract 0.15.3250)
export type WhPackingState = S['WhPackingState'];
export type WhPackingInput = S['WhPackingInput'];
export type WhShipmentList = S['WhShipmentList'];
export type WhItemVariant = S['WhItemVariant'];
export const useWhPacking = () => useQuery({ queryKey: ['wh-packing'], queryFn: () => api.get<WhPackingState>('/warehouse/inbound/packing-settings') });
export const useSetWhPacking = () => {
  const qc = useQueryClient();
  return useMutation<WhPackingState, ApiError, { version: number } & WhPackingInput>({
    mutationFn: ({ version, ...body }) => api.put('/warehouse/inbound/packing-settings', { version, body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['wh-packing'] }); },
  });
};
/** Shipments: parent receipt plus parts, totals rolled up. */
export const useWhShipments = () => useQuery({ queryKey: ['wh-shipments'], queryFn: () => api.get<WhShipmentList>('/warehouse/inbound/shipments', { query: { limit: 50 } }) });
