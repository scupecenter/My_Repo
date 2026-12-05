import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from './client';
import type { components } from './schema';

export type DocumentSearchIndex = components['schemas']['DocumentSearchIndex'];
export type DocumentSearchOcrSettings = components['schemas']['DocumentSearchOcrSettings'];
export type DocumentSearchOcrOptions = components['schemas']['DocumentSearchOcrOptions'];
export type DocumentSearchOcrOptionsSaved = components['schemas']['DocumentSearchOcrOptionsSaved'];

/** 0.15.104: counts of the files whose text is searchable (System Admin only). */
export const useDocumentSearchIndex = () => useQuery({ queryKey: ['documentSearchIndex'], queryFn: () => api.get<DocumentSearchIndex>('/admin/document-search-index') });

/** 0.15.892: the System Admin OCR switch (a reason and If-Match, audited). */
export function useSetDocumentSearchOcr() {
  const qc = useQueryClient();
  return useMutation<DocumentSearchOcrSettings, ApiError, { version: number; body: { enabled: boolean; reason: string } }>({
    mutationFn: ({ version, body }) => api.put('/admin/document-search-index/ocr-enabled', { version, body }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['documentSearchIndex'] }),
  });
}

/** 0.15.8036: the OCR options (languages, pages per file, size cap, files per run); same If-Match as the switch, a reason, audited. */
export function useSaveDocumentSearchOcrOptions() {
  const qc = useQueryClient();
  return useMutation<DocumentSearchOcrOptionsSaved, ApiError, { version: number; body: Partial<DocumentSearchOcrOptions> & { reason: string } }>({
    mutationFn: ({ version, body }) => api.put('/admin/document-search-index/ocr-options', { version, body }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['documentSearchIndex'] }),
  });
}
