import { useQuery } from '@tanstack/react-query';
import { api } from './client';
import type { components } from './schema';

/** FR-7 phase 1 (contract 0.15.1172): how every kind of record is approved, in one read-only shape. */
export type LevelOverview = components['schemas']['LevelOverview'];
export type LevelOverviewRow = components['schemas']['LevelOverviewRow'];

export const useLevelOverview = () => useQuery({ queryKey: ['level-overview'], retry: false, queryFn: () => api.get<LevelOverview>('/matrix/levels') });

/** FR-7 phases 2 and 3 (contract 0.15.9520): who may act at one level of one task, register record or snag. Read only; asked only when the panel is opened. */
export type LevelResolve = components['schemas']['LevelResolve'];
export type LevelResolvePerson = components['schemas']['LevelResolvePerson'];
export type LevelResolveKind = 'task' | 'register' | 'snag';
export const useLevelResolve = (kind: LevelResolveKind, ref: string, level: 'L1' | 'L2', enabled: boolean) =>
  useQuery({ queryKey: ['level-resolve', kind, ref, level], enabled, retry: false, queryFn: () => api.get<LevelResolve>(`/matrix/levels/resolve?kind=${kind}&ref=${encodeURIComponent(ref)}&level=${level}`) });
