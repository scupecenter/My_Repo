import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from './client';
import type { components } from './schema';

type S = components['schemas'];
// Warehouse inbound chain: SSCC pallet labels and scan to receive (contract 0.15.3550)
export type WhSsccState = S['WhSsccState'];
export type WhSsccInput = S['WhSsccInput'];
export type WhPallet = S['WhPallet'];
export type WhPalletLabels = S['WhPalletLabels'];
export type WhPalletFound = S['WhPalletFound'];
export type WhPalletScanResult = S['WhPalletScanResult'];
export type WhPalletReceiveResult = S['WhPalletReceiveResult'];
export type WhReceiveWorklist = S['WhReceiveWorklist'];
export type WhReceiveProgress = S['WhReceiveProgress'];
const P = '/warehouse/inbound';

export const useWhSscc = () => useQuery({ queryKey: ['wh-sscc'], queryFn: () => api.get<WhSsccState>(`${P}/sscc-settings`) });
export const useSetWhSscc = () => {
  const qc = useQueryClient();
  return useMutation<WhSsccState, ApiError, { version: number } & WhSsccInput>({
    mutationFn: ({ version, ...body }) => api.put(`${P}/sscc-settings`, { version, body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['wh-sscc'] }); },
  });
};
export const useWhWorklist = (on: boolean) => useQuery({ queryKey: ['wh-receive-worklist'], enabled: on, queryFn: () => api.get<WhReceiveWorklist>(`${P}/receive-worklist`) });
export const useWhPalletLabels = (movementId: string | null) => useQuery({ queryKey: ['wh-pallet-labels', movementId], enabled: !!movementId, queryFn: () => api.get<WhPalletLabels>(`${P}/receipts/${movementId}/pallet-labels`) });
export const usePrintWhLabels = () => {
  const qc = useQueryClient();
  return useMutation<WhPalletLabels, ApiError, string>({
    mutationFn: (movementId) => api.post(`${P}/receipts/${movementId}/pallet-labels`, { body: {} }),
    onSuccess: (d, id) => { qc.setQueryData(['wh-pallet-labels', id], d); },
  });
};
export const useAssignWhSscc = () => {
  const qc = useQueryClient();
  return useMutation<WhPallet, ApiError, { id: string; sscc?: string | null; reason?: string }>({
    mutationFn: ({ id, ...body }) => api.put(`${P}/pallets/${id}/sscc`, { body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['wh-pallet-labels'] }); },
  });
};
export const findWhPallet = (code: string) => api.get<WhPalletFound>(`${P}/pallet-find`, { query: { code } });
export const scanWhPallet = (id: string, kind: 'pallet' | 'carton' | 'serial', value: string) => api.post<WhPalletScanResult>(`${P}/pallets/${id}/scans`, { body: { kind, value } });
export const receiveWhPallet = (id: string, body: { note?: string | null; accept_gaps?: boolean; received_at?: string | null }) => api.post<WhPalletReceiveResult>(`${P}/pallets/${id}/receive`, { body });
