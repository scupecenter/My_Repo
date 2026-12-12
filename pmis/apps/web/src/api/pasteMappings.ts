import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';
import type { components } from './schema';
import { cleanSavedMapping, type SavedMapping } from '@/lib/pasteHeaders';

/** Contract 0.15.10424 (migration 10424): a person's saved paste column mapping for one register and source. */
export type PasteMapping = components['schemas']['PasteMapping'];
export type PasteMappingInput = components['schemas']['PasteMappingInput'];
/** One bulk grid operation (a header-matched paste, a fill down or a cut) recorded under one bulk_action_id. */
export type RegisterBulkOperation = components['schemas']['RegisterBulkOperation'];
export type RegisterBulkOperationInput = components['schemas']['RegisterBulkOperationInput'];

/** The caller's saved mapping for this register (and source, when named); empty until one is saved. */
export function usePasteMapping(registerKey: string, source = '') {
  return useQuery({
    queryKey: ['paste-mapping', registerKey, source],
    retry: false,
    queryFn: () => api.get<PasteMapping>(`/registers/${registerKey}/paste-mappings`, { query: source ? { source } : undefined }),
    select: (r): SavedMapping => cleanSavedMapping(r.mapping),
  });
}

/** Save (replace) the caller's mapping for this register and source, so the next paste from it maps itself. */
export function useSavePasteMapping(registerKey: string) {
  const qc = useQueryClient();
  return useMutation<PasteMapping, ApiError, PasteMappingInput>({
    mutationFn: (body) => api.put(`/registers/${registerKey}/paste-mappings`, { body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['paste-mapping', registerKey] }); },
  });
}

/** Record one confirmed paste/fill/cut as one bulk operation; the cell writes themselves go through the record update. */
export function useRecordBulkOperation(registerKey: string) {
  return useMutation<RegisterBulkOperation, ApiError, RegisterBulkOperationInput>({
    mutationFn: (body) => api.post(`/registers/${registerKey}/records/bulk-operations`, { body }),
  });
}
