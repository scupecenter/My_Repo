import { useQuery } from '@tanstack/react-query';
import { api } from './client';

export type FileOwnerKind = 'company' | 'snag' | 'document';
export interface RecordFile {
  source: string; id: string; name: string; mime_type: string; size_bytes: number; sha256: string; uploaded_at: string;
  scan_status: 'clean' | 'pending_rescan' | 'infected' | 'legacy';
}

/** GET /files?kind&id: the live files of one record from every active file source (FR-4, 0.15.923). Read only; the storage key is never returned. */
export const useRecordFiles = (kind: FileOwnerKind, id: string | null | undefined, enabled = true) =>
  useQuery({
    queryKey: ['record-files', kind, id], enabled: !!id && enabled,
    queryFn: () => api.get<{ kind: string; id: string; items: RecordFile[]; hidden: number }>('/files', { query: { kind, id: id ?? '' } }),
  });
