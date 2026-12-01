import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';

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
