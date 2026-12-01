import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';
import type { StoreStockRow } from './types';

/** Contract 0.15.1540 (migration 1540): stores of a region (WH-10). Configuration; a store is switched off, never deleted. */
export type WhStore = { id: string; code: string; name_en: string; name_ar: string | null; region_id: number; is_active: boolean; version: number };
export type StoreInput = { code: string; name_en: string; name_ar: string | null; region_id: number; is_active?: boolean; reason: string };

export const useWhStores = (includeInactive = false) => useQuery({ queryKey: ['wh-stores', includeInactive], queryFn: () => api.get<{ items: WhStore[] }>('/warehouse/stores', { query: { include_inactive: includeInactive ? true : undefined } }) });
export function useSaveStore() {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, { id?: string; version?: number; body: StoreInput }>({
    mutationFn: ({ id, version, body }) => (id ? api.put(`/warehouse/stores/${id}`, { body, ...(version ? { version } : {}) }) : api.post('/warehouse/stores', { body })),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['wh-stores'] }); },
  });
}

/** Contract 0.15.1594 (migration 1594): on hand, reserved and available per item and store. A row with store_id null = movements that name no store. */
export const useStoreStock = (storeId?: string) => useQuery({ queryKey: ['wh-store-stock', storeId ?? ''], queryFn: () => api.get<{ items: StoreStockRow[] }>('/warehouse/stock/stores', { query: { store_id: storeId || undefined } }) });

export type PickList = { movement_id: string; doc_no: string | null; record_type: string; kind: string; status: string; site_code: string | null; store_id: string | null; store_code: string | null; bins_enabled: boolean;
  lines: { item_id: string; item_code: string; description: string; uom: string | null; qty: number; bins: { site_code: string; bin_location: string }[] }[] };
/** Contract 0.15.1595: read-only pick list of a movement (lines in walking order by bin). */
export const usePickList = (movementId: string | null) => useQuery({ queryKey: ['wh-pick-list', movementId], enabled: !!movementId, queryFn: () => api.get<PickList>(`/warehouse/movements/${movementId}/pick-list`) });

/** Migration 1602: set or clear the bin of an item in one store (needs the owner-approved grant; the server refuses until then). */
export function useSaveStoreBin() {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, { item_id: string; store_id: string; bin_location: string; reason: string }>({
    mutationFn: ({ item_id, store_id, bin_location, reason }) => api.put(`/warehouse/store-bins/${item_id}/${store_id}`, { body: { bin_location, reason } }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['wh-pick-list'] }); },
  });
}
