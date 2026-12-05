import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';
import type { components } from './schema';

export type DocumentSearchIndex = components['schemas']['DocumentSearchIndex'];
export type DocumentOcrSettings = components['schemas']['DocumentOcrSettings'];
export type DocumentOcrPatch = { enabled?: boolean; langs?: string; max_pages?: number; max_mb?: number; batch?: number; dpi?: number };

/** 0.15.104: counts of the files whose text is searchable (System Admin only). Migration 5068 adds the OCR counts and settings. */
export const useDocumentSearchIndex = () => useQuery({ queryKey: ['documentSearchIndex'], queryFn: () => api.get<DocumentSearchIndex>('/admin/document-search-index') });

/** Migration 5068 (ENG-14 settings on the N-090 engine): save an OCR settings patch (a reason and the version read). */
export function useSaveDocumentOcr() {
  const qc = useQueryClient();
  return useMutation<DocumentOcrSettings, ApiError, { version: number; body: DocumentOcrPatch & { reason: string } }>({
    mutationFn: ({ version, body }) => api.put('/admin/document-search-index/ocr', { version, body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['documentSearchIndex'] }); },
  });
}
