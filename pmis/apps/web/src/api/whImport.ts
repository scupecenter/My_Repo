import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from './client';
import type { components } from './schema';

type S = components['schemas'];
// Warehouse inbound chain P4 (contract 0.15.3380)
export type WhImportRow = S['WhImportRow'];
export type WhImportResult = S['WhImportResult'];
export const useWhImport = () => {
  const qc = useQueryClient();
  return useMutation<WhImportResult, ApiError, { dry_run: boolean; rows: WhImportRow[] }>({
    mutationFn: (body) => api.post<WhImportResult>('/warehouse/inbound/import', { body }),
    onSuccess: (r) => { if (!r.dry_run) { void qc.invalidateQueries({ queryKey: ['wh-movements'] }); void qc.invalidateQueries({ queryKey: ['wh-shipments'] }); void qc.invalidateQueries({ queryKey: ['wh-inbound-report'] }); } },
  });
};
export const useWhItemVariants = (itemId: string) => useQuery({ queryKey: ['wh-variants', itemId], queryFn: () => api.get<components['schemas']['WhItemVariant'][]>(`/warehouse/items/${itemId}/variants`) });
export const useSaveWhItemVariant = (itemId: string) => {
  const qc = useQueryClient();
  return useMutation<components['schemas']['WhItemVariant'], ApiError, components['schemas']['WhItemVariantInput']>({
    mutationFn: (body) => api.put(`/warehouse/items/${itemId}/variants`, { body }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['wh-variants', itemId] }); },
  });
};

// Receipt form (contract 0.15.3381)
export type WhReceiptInput = components['schemas']['StockMovementInput'];
export const lookupWhItem = (code: string) => api.get<{ item_id: string; item_code: string; via: 'code' | 'variant'; variant_code?: string }>('/warehouse/item-lookup', { query: { code } });
export const useCreateWhReceipt = () => {
  const qc = useQueryClient();
  return useMutation<components['schemas']['StockMovement'], ApiError, WhReceiptInput>({
    mutationFn: (body) => api.post('/warehouse/movements', { body }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['wh-movements'] }); void qc.invalidateQueries({ queryKey: ['wh-shipments'] }); void qc.invalidateQueries({ queryKey: ['wh-inbound-report'] }); },
  });
};
