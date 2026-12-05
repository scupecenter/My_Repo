import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from './client';
import type { components } from './schema';

/** Personal record templates (contract 0.15.621). Everything here is the caller's own. */
export type RecordTemplate = components['schemas']['RecordTemplate'];
export type RecordTemplateInput = components['schemas']['RecordTemplateInput'];

export const useRecordTemplates = (registerKey: string, enabled = true) =>
  useQuery({ queryKey: ['record-templates', registerKey], enabled, retry: false, staleTime: 30_000, queryFn: () => api.get<{ items: RecordTemplate[] }>('/record-templates', { query: { register_key: registerKey } }).then((r) => r.items) });

export function useRecordTemplateOps(registerKey: string) {
  const qc = useQueryClient();
  const settle = () => void qc.invalidateQueries({ queryKey: ['record-templates', registerKey] });
  return {
    save: useMutation<RecordTemplate, ApiError, RecordTemplateInput>({ mutationFn: (body) => api.post('/record-templates', { body }), onSuccess: settle }),
    archive: useMutation<RecordTemplate, ApiError, string>({ mutationFn: (id) => api.post(`/record-templates/${id}/archive`), onSuccess: settle }),
  };
}

/** FT-40 (contract 0.15.8074): the template gallery — shared starter record templates, next to the personal ones. */
export type GalleryEntry = components['schemas']['RecordTemplateGalleryEntry'];
export type GalleryState = components['schemas']['RecordTemplateGallery'];

export const useRecordTemplateGallery = (enabled = true) =>
  useQuery({ queryKey: ['record-template-gallery'], enabled, retry: false, staleTime: 30_000, queryFn: () => api.get<GalleryState>('/record-templates/gallery') });

export function useSetRecordTemplateGallery() {
  const qc = useQueryClient();
  return useMutation<GalleryState, ApiError, { entries: GalleryEntry[]; reason: string; version: number }>({
    mutationFn: ({ entries, reason, version }) => api.put('/record-templates/gallery', { body: { entries, reason }, headers: { 'If-Match': `"${version}"` } }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['record-template-gallery'] }),
  });
}
