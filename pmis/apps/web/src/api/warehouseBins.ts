import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';

/** Migration 1491 (item 10): the bin or shelf of an item in one store (site). Off by default (Settings > Registers > Warehouse bins). */
export type WarehouseBin = { item_id: string; site_id: string; site_code: string; bin_location: string; location_id?: string | null; location_path?: string | null; version: number; updated_at?: string };
export type WarehouseBinsSetting = { enabled: boolean; version: number; updated_at: string | null; updated_by: string | null };

/** All bins the caller may see (or one item's). `enabled` false = the setting is off and the screens show nothing. */
export const useWarehouseBins = (itemId?: string, enabled = true) =>
  useQuery({ queryKey: ['warehouse-bins', itemId ?? 'all'], enabled, staleTime: 30_000,
    queryFn: () => api.get<{ enabled: boolean; items: WarehouseBin[] }>('/warehouse/bins', { query: itemId ? { item_id: itemId } : {} }) });

export function useSaveWarehouseBin() {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, { item_id: string; site_id: string; bin_location: string; reason: string }>({
    mutationFn: ({ item_id, site_id, bin_location, reason }) => api.put(`/warehouse/bins/${item_id}/${site_id}`, { body: { bin_location, reason } }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['warehouse-bins'] }); },
  });
}

export const useWarehouseBinsSetting = () => useQuery({ queryKey: ['warehouseBinsSetting'], queryFn: () => api.get<WarehouseBinsSetting>('/settings/warehouse-bins') });

export function useSaveWarehouseBinsSetting() {
  const qc = useQueryClient();
  return useMutation<WarehouseBinsSetting, ApiError, { version: number; body: { enabled: boolean; reason: string } }>({
    mutationFn: ({ version, body }) => api.put('/settings/warehouse-bins', { version, body }),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ['warehouseBinsSetting'] });
      void qc.invalidateQueries({ queryKey: ['warehouse-bins'] });
    },
  });
}
