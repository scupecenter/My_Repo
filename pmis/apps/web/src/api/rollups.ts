import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from './client';
import type { components } from './schema';

/** LH-7 (contract 0.15.1192): stored roll-up definitions, edited in Settings > Registers > Roll-ups. */
export type RollupDef = components['schemas']['RollupDef'];
export type RollupList = components['schemas']['RollupList'];
export type RollupBody = components['schemas']['RollupBody'];

export const useRollups = () => useQuery({ queryKey: ['rollups'], queryFn: () => api.get<RollupList>('/settings/rollups') });

export function useSaveRollup() {
  const qc = useQueryClient();
  return useMutation<RollupDef, ApiError, { code: string; version?: number } & RollupBody>({
    mutationFn: ({ code, version, ...body }) => api.put(`/settings/rollups/${code}`, { version, body }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['rollups'] }); },
  });
}

/** One value as `RegisterRecord.derived` carries it: {value, computed_at, source_count} or {withheld: true}. */
export type RollupShown = { value?: unknown; computed_at?: string; source_count?: number; withheld?: boolean };
