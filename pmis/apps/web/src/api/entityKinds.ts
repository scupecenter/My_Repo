import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from './client';

/** FR-1 (contract 0.15.921): the kinds of record that links, watches, labels and the related panel point at. Anyone signed in reads; Settings edits names, active flag and order. */
export interface EntityKind {
  kind: string;
  name_en: string;
  name_ar: string | null;
  module_key: string | null;
  has_related: boolean;
  is_active: boolean;
  sort_order: number;
  version: number;
  href_template: string | null;
}
type EntityKindPatch = { name_en?: string; name_ar?: string | null; is_active?: boolean; sort_order?: number };

export const useEntityKinds = () =>
  useQuery({ queryKey: ['entity-kinds'], staleTime: 60_000, queryFn: () => api.get<{ items: EntityKind[] }>('/entity-kinds').then((r) => r.items) });

export function useSaveEntityKind() {
  const qc = useQueryClient();
  return useMutation<EntityKind, ApiError, { kind: string; version: number; reason: string } & EntityKindPatch>({
    mutationFn: ({ kind, version, ...body }) => api.patch(`/settings/entity-kinds/${kind}`, { version, body }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['entity-kinds'] }); },
  });
}
