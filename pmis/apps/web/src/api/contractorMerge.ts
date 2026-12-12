import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';

/** Contract 0.15.10840 (migration 10840): merge a duplicate contractor into the one that stays (Settings > Imports). Same door and setting as the site merge. */
export interface ContractorRef { id: string; name: string; type: string }
export interface ContractorMergeMove { table: string; column: string; rows: number }
export interface ContractorMergeConflict { code: string; table?: string; column?: string }
export interface DuplicateMergeSettings { enabled: boolean; similarity_threshold: number; candidate_threshold: number; require_preview: boolean; require_reason: boolean; version: number; updated_at?: string | null; updated_by?: string | null }
export interface ContractorMergePreview { ok: boolean; keep?: ContractorRef; duplicate?: ContractorRef; moves?: ContractorMergeMove[]; aliases?: number; conflicts: ContractorMergeConflict[];
  similarity?: number; duplicate_merge?: DuplicateMergeSettings; is_candidate?: boolean; meets_similarity_threshold?: boolean; auto_suggested?: boolean }
export interface ContractorMergeResult { ok: boolean; keep: ContractorRef; duplicate: ContractorRef; moved: ContractorMergeMove[]; aliases: number }
export interface ContractorMergeLogItem { duplicate_id: string; duplicate_name: string; keep_id: string; keep_name: string; merged_at?: string | null; merged_by?: string | null }
export interface ContractorMergeLog { items: ContractorMergeLogItem[] }

export const useContractorMergePreview = (keep: string, duplicate: string) =>
  useQuery({ queryKey: ['contractor-merge', keep, duplicate], enabled: !!keep && !!duplicate, retry: false,
    queryFn: () => api.get<ContractorMergePreview>('/settings/contractor-merge/preview', { query: { keep, duplicate } }) });
export const useContractorMerge = () => {
  const qc = useQueryClient();
  return useMutation<ContractorMergeResult, ApiError, { keep: string; duplicate: string; reason: string }>({
    mutationFn: (body) => api.post('/settings/contractor-merge', { body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['contractor-merge'] }); void qc.invalidateQueries({ queryKey: ['import-aliases'] }); },
  });
};
export const useContractorMergeLog = (enabled: boolean) => useQuery({ queryKey: ['contractor-merge-log'], retry: false, enabled, queryFn: () => api.get<ContractorMergeLog>('/settings/contractor-merge/log') });

export const useDuplicateMergeSettings = () => useQuery({ queryKey: ['contractor-merge-settings'], retry: false, queryFn: () => api.get<DuplicateMergeSettings>('/settings/contractor-merge/settings') });
export const useSetDuplicateMergeSettings = () => {
  const qc = useQueryClient();
  return useMutation<DuplicateMergeSettings, ApiError, { version: number; body: Omit<DuplicateMergeSettings, 'version' | 'updated_at' | 'updated_by'> & { reason: string } }>({
    mutationFn: ({ version, body }) => api.put('/settings/contractor-merge/settings', { version, body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['contractor-merge-settings'] }); void qc.invalidateQueries({ queryKey: ['contractor-merge'] }); },
  });
};
