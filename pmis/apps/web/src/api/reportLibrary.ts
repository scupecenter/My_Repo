import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';
import { buildFolderTree, type LibraryFolderNode, type LibraryReport } from '@/reports/report-library';

/** C1-1 (migration 10260): report library organisation — folders and tags. */
export interface LibraryTag {
  id: string;
  slug: string;
  name: string;
  report_count: number;
  row_version: number;
}

export interface Library {
  folders: LibraryFolderNode[];
  tags: LibraryTag[];
  reports: LibraryReport[];
}

export const useReportLibrary = (q?: { folder_id?: string; tag_id?: string; search?: string }) => {
  const query = useQuery({
    queryKey: ['reportLibrary', q?.folder_id ?? null, q?.tag_id ?? null, q?.search ?? ''],
    queryFn: () =>
      api
        .get<{ folders: Parameters<typeof buildFolderTree>[0]; tags: LibraryTag[]; reports: LibraryReport[] }>('/reports/library', {
          query: { folder_id: q?.folder_id, tag_id: q?.tag_id, q: q?.search },
        })
        .then((r) => ({ folders: buildFolderTree(r.folders), tags: r.tags, reports: r.reports })),
  });
  return query;
};

export const useSuggestedTags = (reportId: string | null) =>
  useQuery({
    queryKey: ['reportTagSuggest', reportId],
    enabled: !!reportId,
    queryFn: () =>
      api.get<{ tags: { id: string; slug: string; name: string; used_by: number }[] }>('/reports/library/suggest', { query: { report_id: reportId as string } }).then((r) => r.tags),
  });

const useLibraryMutation = <TBody, TResult>(fn: (body: TBody) => Promise<TResult>) => {
  const qc = useQueryClient();
  return useMutation<TResult, ApiError, TBody>({ mutationFn: fn, onSettled: () => void qc.invalidateQueries({ queryKey: ['reportLibrary'] }) });
};

export const useSaveFolder = () =>
  useLibraryMutation((body: { id?: string; parent_id?: string | null; name: string; version?: number; reason: string }) => api.post('/reports/library/folders', { body }));
export const useDeleteFolder = () =>
  useLibraryMutation((body: { id: string; reason: string }) => api.post(`/reports/library/folders/${body.id}/delete`, { body: { reason: body.reason } }));
export const useSaveTag = () =>
  useLibraryMutation((body: { id?: string; name: string; reason: string }) => api.post('/reports/library/tags', { body }));
export const useMergeTags = () =>
  useLibraryMutation((body: { keep_id: string; drop_id: string; reason: string }) => api.post('/reports/library/tags/merge', { body }));
export const useDeleteTag = () =>
  useLibraryMutation((body: { id: string; reason: string }) => api.post(`/reports/library/tags/${body.id}/delete`, { body: { reason: body.reason } }));
export const useAssignFolder = () =>
  useLibraryMutation((body: { report_id: string; folder_id: string | null; reason: string }) => api.post('/reports/library/assign-folder', { body }));
export const useAssignTags = () =>
  useLibraryMutation((body: { report_id: string; tag_ids: string[]; reason: string }) => api.post('/reports/library/assign-tags', { body }));
