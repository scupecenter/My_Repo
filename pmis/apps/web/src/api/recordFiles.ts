import { useQuery } from '@tanstack/react-query';
import { api, downloadFile } from './client';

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

/** The one download for a file listed by GET /files (FR-5 step 4). Slot files and snag photos are served by GET /files/{id}/download (one pipeline, the same audit);
 *  a company document keeps its own route until the server serves it there too (the old routes stay as aliases for one release). Never built from a storage key. */
export const recordFilePath = (f: Pick<RecordFile, 'source' | 'id'>, ownerId: string): string =>
  f.source === 'company_document' ? `/companies/${ownerId}/documents/${f.id}/file` : `/files/${f.id}/download`;

export const downloadRecordFile = (f: Pick<RecordFile, 'source' | 'id'>, ownerId: string) => downloadFile(recordFilePath(f, ownerId));
