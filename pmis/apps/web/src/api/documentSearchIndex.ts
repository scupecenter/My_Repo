import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from './client';
import type { components } from './schema';

export type DocumentSearchIndex = components['schemas']['DocumentSearchIndex'];
export type DocumentSearchOcrSettings = components['schemas']['DocumentSearchOcrSettings'];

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

/** 0.15.1471: the OCR options (languages, pages, largest file, files per run); a reason and If-Match (`ocr_options_version`), audited. */
export type DocumentSearchOcrOptions = components['schemas']['DocumentSearchOcrOptions'];
export function useSaveDocumentOcrOptions() {
  const qc = useQueryClient();
  return useMutation<DocumentSearchOcrOptions, ApiError, { version: number; body: { langs?: string; max_pages?: number; max_mb?: number; batch?: number; reason: string } }>({
    mutationFn: ({ version, body }) => api.put('/admin/document-search-index/ocr-options', { version, body }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['documentSearchIndex'] }),
  });
}
