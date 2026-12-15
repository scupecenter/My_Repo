import { persistedSurfaceClient, type PersistedSurfaceClient } from './persistedSurface';

export type {
  PersistedSurfaceRecord as Perf57Record,
  PersistedSurfaceData as Perf57SurfaceData,
} from './persistedSurface';

export function perf57Client(group = 'measure') {
  return persistedSurfaceClient('/pmo/settings/perf57', ['perf57', group]);
}
export type Perf57Client = PersistedSurfaceClient;
