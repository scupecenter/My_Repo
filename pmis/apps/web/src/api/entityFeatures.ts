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

