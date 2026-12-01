import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';
import type { StockMovement } from './types';

/** WH-1 (migration 1459, contract 0.15.1459): warehouse stock count. A draft: the switch is off by default. */
export interface StockCountPublic { enabled: boolean }
export interface StockCountSetting extends StockCountPublic { version: number; updated_at: string | null; updated_by: { id: string; display_name: string } | null }

/** The switch, for any signed-in user. While it is off (or not loaded) the screens show no count button. */
export const useStockCountSwitch = () => useQuery({ queryKey: ['stock-count'], retry: false, staleTime: 60_000, queryFn: () => api.get<StockCountPublic>('/warehouse/stock-count-settings') });
export const useStockCountSetting = () => useQuery({ queryKey: ['stock-count-setting'], retry: false, queryFn: () => api.get<StockCountSetting>('/settings/warehouse-stock-count') });
export const useSetStockCount = () => {
  const qc = useQueryClient();
  return useMutation<StockCountSetting, ApiError, { version: number; reason: string; enabled: boolean }>({
    mutationFn: ({ version, ...body }) => api.put('/settings/warehouse-stock-count', { version, body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['stock-count-setting'] }); void qc.invalidateQueries({ queryKey: ['stock-count'] }); },
  });
};

/** The count posts one ordinary adjustment movement (variance lines only); the approval chain is the existing one. */
export const usePostCountAdjustment = () => {
  const qc = useQueryClient();
  return useMutation<StockMovement, ApiError, { reason: string; remark: string; lines: { item_id: string; qty: number }[] }>({
    mutationFn: (body) => api.post<StockMovement>('/warehouse/movements', { body: { record_type: 'adj', ...body } }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['wh-stock'] }); void qc.invalidateQueries({ queryKey: ['wh-movements'] }); },
  });
};
