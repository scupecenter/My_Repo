import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './client';

/**
 * GAP2-08 (migration 9120, Settings > Workflow > Advanced operations > document_review):
 * document version compare/redlining and multi-reviewer stamps. Every route is
 * gated server-side by the `document_review` area; the UI only shows when it is on.
 */
export type StampType = 'reviewed' | 'approved' | 'rejected' | 'commented';

export interface ReviewStamp {
  id: string; file_id: string; review_id: string | null; reviewer_id: string;
  stamp_type: StampType; note: string | null; position: Record<string, unknown>;
  round: number; created_at: string;
}
export interface StampsSummary {
  file_id: string; min_reviewers: number; approved_reviewers: number; rejected_reviewers: number;
  state: 'pending' | 'approved' | 'rejected'; items: ReviewStamp[];
}
export interface RedlineWord { type: 'added' | 'removed'; text: string }
export interface VersionReview {
  id: string; file_id: string; compare_file_id: string; same_slot: boolean;
  metadata_diff: {
    version: { from: number; to: number };
    original_name: { from: string; to: string };
    size_bytes: { from: number; to: number };
    sha256_changed: boolean;
    mime_type: { from: string | null; to: string | null };
  };
  redlines: RedlineWord[]; added_words: number; removed_words: number;
  text_available: boolean; created_by: string; created_at: string;
}

/** Compare one file against another version (the redline and metadata diff land in document_version_reviews). */
export const useDocCompare = () =>
  useMutation<VersionReview, Error, { file_id: string; compare_file_id: string; reason?: string }>({
    mutationFn: (b) => api.post<VersionReview>('/document-review/compare', { body: b }),
  });

export const useDocStamps = (fileId: string | null) =>
  useQuery({
    queryKey: ['doc-stamps', fileId], enabled: !!fileId, retry: false,
    queryFn: () => api.get<StampsSummary>(`/document-review/files/${fileId}/stamps`),
  });

/** reviewed/approved/rejected/commented per reviewer and round; the server refuses the uploader's own approve stamp. */
export function useDocStamp(fileId: string) {
  const qc = useQueryClient();
  return useMutation<{ stamp: ReviewStamp; summary: StampsSummary; min_reviewers: number }, Error,
    { stamp_type: StampType; note?: string; round?: number; review_id?: string | null }>({
    mutationFn: (b) => api.post('/document-review/stamps', { body: { ...b, file_id: fileId } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['doc-stamps', fileId] }),
  });
}
