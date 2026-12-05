import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';

/** Migration 3520 (WH-CNT): cycle counting of the central stock. Off by default (Settings > Registers > Cycle counting). */
export type CountsSetting = { enabled: boolean; freeze: boolean; require_reason: boolean; version: number; updated_at?: string | null; updated_by?: string | null };
export type CountLine = {
  item_id: string; item_code: string; item_name?: string; unit?: string | null; location_id?: string | null; location_path?: string | null;
  snapshot_qty: number; counted_qty?: number | null; book_qty?: number | null; variance?: number | null; reason_code?: string | null; note?: string | null; counted_at?: string | null;
};
export type CountSheet = {
  id: string; doc_no: string; site_id?: string | null; site_code?: string | null; location_id?: string | null; location_path?: string | null; status: 'open' | 'closed' | 'cancelled'; freeze: boolean;
  note?: string | null; adjustment_movement_id?: string | null; adjustment_record_id?: string | null; close_reason?: string | null; created_at: string; closed_at?: string | null; version: number; lines: CountLine[];
};
export type CountRow = { id: string; doc_no: string; site_code?: string | null; location_path?: string | null; status: string; freeze?: boolean; note?: string | null; lines: number; counted: number; adjustment_record_id?: string | null; created_at: string; closed_at?: string | null; version: number };
export type CountList = { settings: CountsSetting; items: CountRow[] };
export const REASON_CODES = ['damaged', 'lost', 'found', 'miscount', 'other'] as const;

export const useWarehouseCounts = (enabled = true) => useQuery({ queryKey: ['warehouse-counts'], enabled, staleTime: 15_000, queryFn: () => api.get<CountList>('/warehouse/counts') });
export const useWarehouseCount = (id?: string) => useQuery({ queryKey: ['warehouse-count', id], enabled: !!id, queryFn: () => api.get<CountSheet>(`/warehouse/counts/${id}`) });

function useCountMutation<V>(fn: (v: V) => Promise<CountSheet>) {
  const qc = useQueryClient();
  return useMutation<CountSheet, ApiError, V>({
    mutationFn: fn,
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['warehouse-counts'] }); void qc.invalidateQueries({ queryKey: ['warehouse-count'] }); void qc.invalidateQueries({ queryKey: ['warehouse-movements'] }); },
  });
}
export const useOpenCount = () => useCountMutation((body: { reason: string; site_id?: string | null; location_id?: string | null; item_ids?: string[]; all_with_stock?: boolean; note?: string | null }) => api.post<CountSheet>('/warehouse/counts', { body }));
export const useAddCountItem = () => useCountMutation((v: { id: string; item_id: string; reason: string }) => api.post<CountSheet>(`/warehouse/counts/${v.id}/items`, { body: { item_id: v.item_id, reason: v.reason } }));
export const useEnterCounts = () => useCountMutation((v: { id: string; version: number; reason: string; lines: { item_id: string; counted_qty: number | null; reason_code?: string | null; note?: string | null }[] }) =>
  api.put<CountSheet>(`/warehouse/counts/${v.id}/lines`, { version: v.version, body: { reason: v.reason, lines: v.lines } }));
export const useCloseCount = () => useCountMutation((v: { id: string; version: number; reason: string }) => api.post<CountSheet>(`/warehouse/counts/${v.id}/close`, { version: v.version, body: { reason: v.reason } }));
export const useCancelCount = () => useCountMutation((v: { id: string; version: number; reason: string }) => api.post<CountSheet>(`/warehouse/counts/${v.id}/cancel`, { version: v.version, body: { reason: v.reason } }));

export const useCountsSetting = () => useQuery({ queryKey: ['warehouseCountsSetting'], queryFn: () => api.get<CountsSetting>('/settings/warehouse-counts') });
export function useSaveCountsSetting() {
  const qc = useQueryClient();
  return useMutation<CountsSetting, ApiError, { version: number; body: { enabled?: boolean; freeze?: boolean; require_reason?: boolean; reason: string } }>({
    mutationFn: ({ version, body }) => api.put('/settings/warehouse-counts', { version, body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['warehouseCountsSetting'] }); void qc.invalidateQueries({ queryKey: ['warehouse-counts'] }); },
  });
}
