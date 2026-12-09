import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';
import type { components } from './schema';

/** FR-7 phase 1 (contract 0.15.1172): how every kind of record is approved, in one read-only shape. */
export type LevelOverview = components['schemas']['LevelOverview'];
export type LevelOverviewRow = components['schemas']['LevelOverviewRow'];

export const useLevelOverview = () => useQuery({ queryKey: ['level-overview'], retry: false, queryFn: () => api.get<LevelOverview>('/matrix/levels') });

/** FR-7 phase 2-3 (migration 3913): the cell, rule and people of one level of one task, register record or snag. Read only. */
export type LevelKind = 'task' | 'register' | 'snag';
export type LevelName = 'entry' | 'review' | 'approve';
export type LevelResolved = { kind: string; ref: string; level: string; cell_id?: string | null; rule: string; people: { user_id: string; via_group?: string | null }[] };
export const useLevelResolve = (kind: LevelKind, ref: string, level: LevelName, enabled: boolean) => useQuery({
  queryKey: ['level-resolve', kind, ref, level], enabled, retry: false,
  queryFn: () => api.get<LevelResolved>('/matrix/levels/resolve', { query: { kind, ref, level } }),
});

/** FR-7 phase 4 (migration 3914): the setting levels.use_resolver. Same answers on and off. */
export type LevelResolverSetting = { enabled: boolean; version: number };
export const useLevelResolverSetting = () => useQuery({ queryKey: ['level-resolver-setting'], retry: false, queryFn: () => api.get<LevelResolverSetting>('/matrix/levels/resolver') });
export function useSetLevelResolver() {
  const qc = useQueryClient();
  return useMutation<LevelResolverSetting, ApiError, { enabled: boolean; reason: string; version: number }>({
    mutationFn: ({ enabled, reason, version }) => api.put<LevelResolverSetting>('/matrix/levels/resolver', { version, body: { enabled, reason } }),
    onSuccess: (r) => qc.setQueryData(['level-resolver-setting'], r),
  });
}
