import { useQuery } from '@tanstack/react-query';
import { api } from './client';
import type { components } from './schema';

/** FR-7 phase 1 (contract 0.15.1172): how every kind of record is approved, in one read-only shape. */
export type LevelOverview = components['schemas']['LevelOverview'];
export type LevelOverviewRow = components['schemas']['LevelOverviewRow'];

export const useLevelOverview = () => useQuery({ queryKey: ['level-overview'], retry: false, queryFn: () => api.get<LevelOverview>('/matrix/levels') });
