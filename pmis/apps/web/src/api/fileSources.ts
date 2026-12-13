import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from './client';

/** FR-4 (contract 0.15.923): the tables that own stored files. Anyone signed in reads; Settings edits names, active flag and order. */
export interface FileSource {
  source: string;
  name_en: string;
  name_ar: string | null;
  owner_kind: string;
  module_key: string | null;
  is_active: boolean;
  sort_order: number;
  version: number;
}
type FileSourcePatch = { name_en?: string; name_ar?: string | null; is_active?: boolean; sort_order?: number };

export const useFileSources = () =>
  useQuery({ queryKey: ['file-sources'], staleTime: 60_000, queryFn: () => api.get<{ items: FileSource[] }>('/file-sources').then((r) => r.items) });

export function useSaveFileSource() {
  const qc = useQueryClient();
  return useMutation<FileSource, ApiError, { source: string; version: number; reason: string } & FileSourcePatch>({
    mutationFn: ({ source, version, ...body }) => api.patch(`/settings/file-sources/${source}`, { version, body }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['file-sources'] }); },
  });
}

type RecordFiles = Array<{
  source: string;
  id: string;
  name: string | null;
  mime_type: string | null;
  size_bytes: number | null;
  sha256: string | null;
  uploaded_at: string | null;
  scan_status: string;
  module_key: string | null;
}>;
/** The live files of one record from every file source (contract 0.15.923). */
export const useRecordFiles = (kind: string, id: string) =>
  useQuery({ queryKey: ['record-files', kind, id], enabled: !!kind && !!id, queryFn: () => api.get<RecordFiles>(`/files?kind=${encodeURIComponent(kind)}&id=${encodeURIComponent(id)}`) });
