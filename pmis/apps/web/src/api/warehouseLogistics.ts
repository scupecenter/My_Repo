import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';

/** Contract 0.15.342 (migration 0413): reorder limits and supplier returns (RMA) of the Warehouse. */
export type ReorderLimit = { item_id: string; item_code: string; item_name: string; uom: string | null; reorder_level: number; reorder_qty: number | null; max_level?: number | null; available: number; below_reorder: boolean; version: number };
export type Rma = { id: string; rma_no: string; item_id: string; item_code: string; item_name: string; qty: number; supplier: string; status: 'sent' | 'replaced' | 'credited' | 'rejected' | 'closed'; reason: string; movement_id: string | null; sent_on: string; resolved_on: string | null; resolution_note: string | null; version: number; created_at: string };
export type ReorderLimit = { item_id: string; item_code: string; item_name: string; uom: string | null; reorder_level: number; reorder_qty: number | null; max_level?: number | null; available: number; below_reorder: boolean; version: number };
export type Rma = { id: string; rma_no: string; item_id: string; item_code: string; item_name: string; qty: number; supplier: string; supplier_party_id?: string | null; status: 'sent' | 'replaced' | 'credited' | 'rejected' | 'closed'; reason: string; movement_id: string | null; sent_on: string; resolved_on: string | null; resolution_note: string | null; version: number; created_at: string };

export const useReorderLimits = (enabled = true) => useQuery({ queryKey: ['wh-reorder'], enabled, queryFn: () => api.get<{ items: ReorderLimit[] }>('/warehouse/reorder-limits') });
export function useSaveReorderLimit() {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, { item_id: string; version?: number; reorder_level: number | null; reorder_qty: number | null; reason: string }>({
    mutationFn: ({ item_id, version, reorder_level, reorder_qty, reason }) => api.put(`/warehouse/reorder-limits/${item_id}`, { body: { reorder_level, reorder_qty, reason }, ...(version ? { version } : {}) }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['wh-reorder'] }); },
  });
}
export const useRmaList = (status: string) => useQuery({ queryKey: ['wh-rma', status], queryFn: () => api.get<{ items: Rma[] }>('/warehouse/rma', { query: status ? { status } : {} }) });
export function useCreateRma() {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, { item_id: string; qty: number; supplier: string; reason: string; supplier_party_id?: string | null; movement_id?: string | null }>({
    mutationFn: (body) => api.post('/warehouse/rma', { body }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['wh-rma'] }); },
  });
}
export function useSetRmaStatus() {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, { id: string; version: number; status: 'replaced' | 'credited' | 'rejected' | 'closed'; note: string }>({
    mutationFn: ({ id, version, status, note }) => api.post(`/warehouse/rma/${id}/status`, { body: { status, ...(note ? { note } : {}) }, version }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['wh-rma'] }); },
  });
}

/** Item 10: the optional top level of an item (the limit must exist); the suggested order quantity is this minus the available stock. */
export function useSaveReorderMax() {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, { item_id: string; max_level: number | null; reason: string }>({
    mutationFn: ({ item_id, max_level, reason }) => api.put(`/warehouse/reorder-max/${item_id}`, { body: { max_level, reason } }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['wh-reorder'] }); },
  });
}
/** 1517 (WH-11): the supplier parties of the RMA form and the draft taken from the latest returned-to-supplier exit of an item. */
export type RmaPrefill = { movement: { movement_id: string; qty: number; at: string } | null; supplier: string | null; supplier_party_id: string | null };
export const useRmaSuppliers = (enabled = true) => useQuery({ queryKey: ['wh-rma-suppliers'], enabled, queryFn: () => api.get<{ items: { id: string; name: string }[] }>('/warehouse/rma/suppliers') });
export const fetchRmaPrefill = (itemId: string) => api.get<RmaPrefill>('/warehouse/rma/prefill', { query: { item_id: itemId } });
