import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from './client';
import type { components } from './schema';

type S = components['schemas'];
// Warehouse advance shipping notice (contract 0.15.3450)
export type WhAsnState = S['WhAsnState'];
export type WhAsn = S['WhAsn'];
export type WhAsnVariance = S['WhAsnVariance'];
export const useWhAsnSettings = () => useQuery({ queryKey: ['wh-asn-settings'], queryFn: () => api.get<WhAsnState>('/warehouse/inbound/asn-settings') });
export const useSetWhAsnSettings = () => {
  const qc = useQueryClient();
  return useMutation<WhAsnState, ApiError, { version: number } & S['WhAsnInput']>({
    mutationFn: ({ version, ...body }) => api.put('/warehouse/inbound/asn-settings', { version, body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['wh-asn-settings'] }); },
  });
};
export const fetchWhAsn = (shipmentNo: string) => api.get<WhAsn>('/warehouse/inbound/asn', { query: { shipment_no: shipmentNo } });
export const useWhAsnVariance = (shipmentNo: string) => useQuery({ queryKey: ['wh-asn-variance', shipmentNo], enabled: shipmentNo.trim() !== '',
  queryFn: () => api.get<WhAsnVariance>('/warehouse/inbound/asn-variance', { query: { shipment_no: shipmentNo } }) });
export const useSaveWhAsn = () => {
  const qc = useQueryClient();
  return useMutation<{ shipment_no: string; lines: number }, ApiError, { shipmentNo: string } & S['WhAsnSaveInput']>({
    mutationFn: ({ shipmentNo, ...body }) => api.put(`/warehouse/inbound/asn/${encodeURIComponent(shipmentNo)}`, { body }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['wh-asn-variance'] }); },
  });
};
