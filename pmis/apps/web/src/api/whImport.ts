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
