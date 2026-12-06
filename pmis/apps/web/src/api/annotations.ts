import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';

export type AnnotationStatus = 'open' | 'resolved' | 'approved';
export type AnnotationDecision = 'approve' | 'request_changes' | 'reject';

export interface MediaAnnotation {
  id: string; media_kind: 'document_file' | 'snag_photo'; media_id: string; page_no: number;
  x: number; y: number; body: string; author_id: string | null; status: AnnotationStatus;
  task_id: string | null; checklist_item_id: string | null; round: number;
  region_id: number; created_at: string; resolved_at: string | null;
}

export interface AnnotationRound {
  id: string; annotation_id: string; round: number; decision: AnnotationDecision;
  decided_by: string | null; note: string | null; decided_at: string;
}

export const useMediaAnnotations = (kind: string, mediaId: string) => useQuery({
  queryKey: ['media-annotations', kind, mediaId],
  queryFn: () => api.get<{ items: MediaAnnotation[] }>('/media/annotations', { query: { media_kind: kind, media_id: mediaId } }),
});

export const useMediaAnnotation = (id: string | null) => useQuery({
  queryKey: ['media-annotations', id],
  queryFn: () => api.get<{ annotation: MediaAnnotation; rounds: AnnotationRound[] }>(`/media/annotations/${id}`),
  enabled: id !== null,
});

export const useAddMediaAnnotation = (kind: string, mediaId: string) => {
  const qc = useQueryClient();
  return useMutation<MediaAnnotation, ApiError, { page_no?: number; x: number; y: number; body: string; task_id?: string | null }>({
    mutationFn: (body) => api.post('/media/annotations', { body: { media_kind: kind, media_id: mediaId, ...body } }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['media-annotations', kind, mediaId] }); },
  });
};

export const useDecideMediaAnnotation = (kind: string, mediaId: string) => {
  const qc = useQueryClient();
  return useMutation<MediaAnnotation, ApiError, { id: string; decision: AnnotationDecision; note?: string | null }>({
    mutationFn: ({ id, decision, note }) => api.post(`/media/annotations/${id}/decide`, { body: { decision, note } }),
    onSettled: (_d, _v, ctx) => {
      void qc.invalidateQueries({ queryKey: ['media-annotations', kind, mediaId] });
      if (ctx) void qc.invalidateQueries({ queryKey: ['media-annotations', ctx.id] });
    },
  });
};

export const useResolveMediaAnnotation = (kind: string, mediaId: string) => {
  const qc = useQueryClient();
  return useMutation<MediaAnnotation, ApiError, { id: string; resolved: boolean }>({
    mutationFn: ({ id, resolved }) => api.post(`/media/annotations/${id}/resolve`, { body: { resolved } }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['media-annotations', kind, mediaId] }); },
  });
};
