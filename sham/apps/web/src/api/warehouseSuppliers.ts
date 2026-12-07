import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';

/** Contract 0.15.1541 (migration 1541): the suppliers of a warehouse item, one preferred and the others optional (WH-10). */
export type ItemSupplier = { supplier_party_id: string; supplier: string; is_preferred: boolean; is_active: boolean };
export type ItemSupplierState = 'listed' | 'preferred' | 'removed';

export const useItemSuppliers = (itemId: string | null) => useQuery({ queryKey: ['wh-item-suppliers', itemId], enabled: !!itemId, queryFn: () => api.get<{ items: ItemSupplier[] }>(`/warehouse/items/${itemId}/suppliers`) });
export function useSaveItemSupplier() {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, { item_id: string; party_id: string; state: ItemSupplierState; reason: string }>({
    mutationFn: ({ item_id, party_id, state, reason }) => api.put(`/warehouse/items/${item_id}/suppliers/${party_id}`, { body: { state, reason } }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['wh-item-suppliers'] }); },
  });
}
