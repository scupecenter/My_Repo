import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';

/** WH-2 (migration 1484, contract 0.15.1484): goods receipt checked against the Procurement order. A draft: the switch is off by default. */
export interface PoReceiptCheckPublic { enabled: boolean }
export interface PoReceiptCheckSetting extends PoReceiptCheckPublic { version: number; updated_at: string | null; updated_by: { id: string; display_name: string } | null }

/** The switch, for any signed-in user. While it is off (or not loaded) the receipt and the order show nothing new. */
export const usePoReceiptCheckSwitch = () => useQuery({ queryKey: ['po-receipt-check'], retry: false, staleTime: 60_000, queryFn: () => api.get<PoReceiptCheckPublic>('/warehouse/po-receipt-check-settings') });
export const usePoReceiptCheckSetting = () => useQuery({ queryKey: ['po-receipt-check-setting'], retry: false, queryFn: () => api.get<PoReceiptCheckSetting>('/settings/warehouse-po-receipt-check') });
export const useSetPoReceiptCheck = () => {
  const qc = useQueryClient();
  return useMutation<PoReceiptCheckSetting, ApiError, { version: number; reason: string; enabled: boolean }>({
    mutationFn: ({ version, ...body }) => api.put('/settings/warehouse-po-receipt-check', { version, body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['po-receipt-check-setting'] }); void qc.invalidateQueries({ queryKey: ['po-receipt-check'] }); },
  });
};

/** One order line as stored in the order record: item_code and qty are required; unit and name are optional; extra keys pass through. */
export interface OrderLine { item_code: string; qty: number; unit?: string; name?: string; [k: string]: unknown }
export interface OrderLineStatusLine { item_code: string; name: string | null; unit: string | null; ordered: number; received: number; pending: number; open: number }
export type OrderReceivedStatus = 'not_received' | 'partially_received' | 'received' | 'over_received';
export interface OrderLineStatus { lines: OrderLineStatusLine[]; status: OrderReceivedStatus; version: number; state: string }

/** The line status of one order (ordered, received, pending, open per line, and the derived received status). 404 when the caller cannot see the order. */
export const useOrderLineStatus = (entityId: string | undefined, on = true) =>
  useQuery({ queryKey: ['proc-order-lines', entityId], retry: false, enabled: Boolean(entityId) && on, queryFn: () => api.get<OrderLineStatus>(`/registers/procurement/${entityId}/order-lines`) });

/** Replace the lines of a draft order (entry state only; Procurement edit, a reason, If-Match). An approved order is history and is never rewritten. */
export const useSaveOrderLines = (entityId: string) => {
  const qc = useQueryClient();
  return useMutation<OrderLineStatus, ApiError, { version: number; reason: string; lines: OrderLine[] }>({
    mutationFn: ({ version, ...body }) => api.put(`/registers/procurement/${entityId}/order-lines`, { version, body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['proc-order-lines', entityId] }); void qc.invalidateQueries({ queryKey: ['register-records'] }); },
  });
};
