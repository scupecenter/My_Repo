import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from './client';
import type { components } from './schema';

/** FR-4 (contract 0.15.923): the tables that own stored files. Anyone signed in reads; Settings edits names, active flag and order. */
export type FileSource = components['schemas']['FileSource'];
export type FileSourcePatch = components['schemas']['FileSourcePatch'];

export const useFileSources = () =>
  useQuery({ queryKey: ['file-sources'], staleTime: 60_000, queryFn: () => api.get<{ items: FileSource[] }>('/file-sources').then((r) => r.items) });

export function useSaveFileSource() {
  const qc = useQueryClient();
  return useMutation<FileSource, ApiError, { source: string; version: number; reason: string } & FileSourcePatch>({
    mutationFn: ({ source, version, ...body }) => api.patch(`/settings/file-sources/${source}`, { version, body }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['file-sources'] }); },
  });
}

