import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from './client';
import type { components } from './schema';

/** FR-1 (contract 0.15.921): the kinds of record that links, watches, labels and the related panel point at. Anyone signed in reads; Settings edits names, active flag and order. */
export type EntityKind = components['schemas']['EntityKind'];
export type EntityKindPatch = components['schemas']['EntityKindPatch'];

export const useEntityKinds = () =>
  useQuery({ queryKey: ['entity-kinds'], staleTime: 60_000, queryFn: () => api.get<{ items: EntityKind[] }>('/entity-kinds').then((r) => r.items) });

export function useSaveEntityKind() {
  const qc = useQueryClient();
  return useMutation<EntityKind, ApiError, { kind: string; version: number; reason: string } & EntityKindPatch>({
    mutationFn: ({ kind, version, ...body }) => api.patch(`/settings/entity-kinds/${kind}`, { version, body }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['entity-kinds'] }); },
  });
}
