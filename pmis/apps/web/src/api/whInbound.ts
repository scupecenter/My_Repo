import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from './client';
import type { components } from './schema';

type S = components['schemas'];
// Warehouse inbound chain P1 (contract 0.15.3240)
export type WhInboundState = S['WhInboundState'];
export type WhInboundInput = S['WhInboundInput'];
export type WhInboundReport = S['WhInboundReport'];
export const useWhInbound = () => useQuery({ queryKey: ['wh-inbound'], queryFn: () => api.get<WhInboundState>('/warehouse/inbound/settings') });
export const useSetWhInbound = () => {
  const qc = useQueryClient();
  return useMutation<WhInboundState, ApiError, { version: number } & WhInboundInput>({
    mutationFn: ({ version, ...body }) => api.put('/warehouse/inbound/settings', { version, body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['wh-inbound'] }); void qc.invalidateQueries({ queryKey: ['wh-inbound-report'] }); },
  });
};
/** Receipts that miss a required shipment field. */
export const useWhInboundReport = () => useQuery({ queryKey: ['wh-inbound-report'], queryFn: () => api.get<WhInboundReport>('/warehouse/inbound/report', { query: { limit: 50 } }) });
