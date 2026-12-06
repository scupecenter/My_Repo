import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from './client';
import type { components } from './schema';

/** FR-5 (contract 0.15.924): which features each kind of record has. Anyone signed in reads; Settings edits names, active flag and order. */
export type EntityFeature = components['schemas']['EntityFeature'];
export type EntityFeaturePatch = components['schemas']['EntityFeaturePatch'];

export const useEntityFeatures = () =>
  useQuery({ queryKey: ['entity-features'], staleTime: 60_000, queryFn: () => api.get<{ items: EntityFeature[] }>('/entity-features').then((r) => r.items) });

export function useSaveEntityFeature() {
  const qc = useQueryClient();
  return useMutation<EntityFeature, ApiError, { code: string; version: number; reason: string } & EntityFeaturePatch>({
    mutationFn: ({ code, version, ...body }) => api.patch(`/settings/entity-features/${code}`, { version, body }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['entity-features'] }); },
  });
}


export type EntityComments = { items: components['schemas']['Comment'][]; page: { limit: number; next_cursor: string | null } };
/** The comment thread of any record whose kind has the comments feature (contract 0.15.925). Same rows and checks as the task and register-record readers. */
export const useEntityComments = (kind: string, id: string) =>
  useQuery({ queryKey: ['entity-comments', kind, id], enabled: !!kind && !!id, queryFn: () => api.get<EntityComments>(`/entities/${encodeURIComponent(kind)}/${encodeURIComponent(id)}/comments`) });

/** FR-6b..d (contract 0.15.926): follow, labels and activity of any record by kind and id. The same services answer as for the old routes. */
const ent = (kind: string, id: string, what: string) => `/entities/${encodeURIComponent(kind)}/${encodeURIComponent(id)}/${what}`;
export const useEntityLabels = (kind: string, id: string) =>
  useQuery({ queryKey: ['entity-labels', kind, id], enabled: !!kind && !!id, queryFn: () => api.get<{ items: Record<string, unknown>[] }>(ent(kind, id, 'labels')) });
export const useEntityActivity = (kind: string, id: string) =>
  useQuery({ queryKey: ['entity-activity', kind, id], enabled: !!kind && !!id, queryFn: () => api.get<{ items: Record<string, unknown>[]; page: { limit: number; next_cursor: string | null } }>(ent(kind, id, 'activity')) });
export type EntityFeedItem = { kind: 'history' | 'comment' | 'link' | 'lock'; at: string; id: string } & Record<string, unknown>;
/** FR-6 step 2 (contract 0.15.927): one feed of history steps, comments, links and lock changes of a record, oldest first. Each source keeps its own read checks, so a kind without the feed answers 404 and the caller shows nothing. */
export const useEntityFeed = (kind: string, id: string) =>
  useQuery({ queryKey: ['entity-feed', kind, id], enabled: !!kind && !!id, retry: false, queryFn: () => api.get<{ items: EntityFeedItem[]; page: { limit: number; next_cursor: string | null } }>(`${ent(kind, id, 'activity')}?include=comments,links,locks`) });
export const useEntityFollow = (kind: string, id: string) => {
  const qc = useQueryClient();
  const done = () => qc.invalidateQueries({ queryKey: ['follows'] });
  return {
    follow: useMutation({ mutationFn: () => api.put(ent(kind, id, 'follow')), onSuccess: done }),
    unfollow: useMutation({ mutationFn: () => api.del(ent(kind, id, 'follow')), onSuccess: done }),
  };
};
