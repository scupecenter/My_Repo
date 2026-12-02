import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';
import type { WarehouseBinsSetting } from './warehouseBins';

/** Migration 3490 (WH-LOC): aisle, rack and bin locations below a store. Off by default (Settings > Registers > Warehouse locations). */
export type WarehouseLocation = {
  id: string; site_id: string; parent_id: string | null; kind: 'aisle' | 'rack' | 'bin'; code: string; label: string | null; path: string; active: boolean; version: number;
  updated_at?: string; site_code?: string; items_placed?: number;
};
export type WarehouseLocationList = { enabled: boolean; items: WarehouseLocation[] };

export const useWarehouseLocations = (siteId?: string, enabled = true) =>
  useQuery({ queryKey: ['warehouse-locations', siteId ?? 'all'], enabled, staleTime: 30_000,
    queryFn: () => api.get<WarehouseLocationList>('/warehouse/locations', { query: siteId ? { site_id: siteId } : {} }) });

const refresh = (qc: ReturnType<typeof useQueryClient>) => {
  void qc.invalidateQueries({ queryKey: ['warehouse-locations'] });
  void qc.invalidateQueries({ queryKey: ['warehouse-bins'] });
};

export function useCreateWarehouseLocation() {
  const qc = useQueryClient();
  return useMutation<WarehouseLocation, ApiError, { site_id: string; parent_id: string | null; kind: WarehouseLocation['kind']; code: string; label: string | null; reason: string }>({
    mutationFn: (body) => api.post<WarehouseLocation>('/warehouse/locations', { body }),
    onSettled: () => refresh(qc),
  });
}

export function useUpdateWarehouseLocation() {
  const qc = useQueryClient();
  return useMutation<WarehouseLocation, ApiError, { id: string; version: number; code: string; label: string | null; active: boolean; reason: string }>({
    mutationFn: ({ id, version, ...body }) => api.patch<WarehouseLocation>(`/warehouse/locations/${id}`, { version, body }),
    onSettled: () => refresh(qc),
  });
}

export function useDeleteWarehouseLocation() {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, { id: string; reason: string }>({
    mutationFn: ({ id, reason }) => api.del(`/warehouse/locations/${id}`, { body: { reason } }),
    onSettled: () => refresh(qc),
  });
}

export function usePlaceWarehouseItem() {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, { item_id: string; site_id: string; location_id: string | null; reason: string }>({
    mutationFn: ({ item_id, site_id, location_id, reason }) => api.put(`/warehouse/bins/${item_id}/${site_id}/location`, { body: { location_id, reason } }),
    onSettled: () => refresh(qc),
  });
}

export const useWarehouseLocationsSetting = () => useQuery({ queryKey: ['warehouseLocationsSetting'], queryFn: () => api.get<WarehouseBinsSetting>('/settings/warehouse-locations') });

export function useSaveWarehouseLocationsSetting() {
  const qc = useQueryClient();
  return useMutation<WarehouseBinsSetting, ApiError, { version: number; body: { enabled: boolean; reason: string } }>({
    mutationFn: ({ version, body }) => api.put('/settings/warehouse-locations', { version, body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['warehouseLocationsSetting'] }); refresh(qc); },
  });
}

/** The picking order of items in a store by location (read only; items without a location last). */
export const pickOrder = (siteId: string, itemIds: string[]) =>
  api.post<{ enabled: boolean; items: { item_id: string; location_id: string | null; location_path: string | null; bin_location: string | null }[] }>('/warehouse/pick-order', { body: { site_id: siteId, item_ids: itemIds } });
