import { persistedSurfaceClient, type PersistedSurfaceClient } from './persistedSurface';

export type {
  PersistedSurfaceField as Ai48Field,
  PersistedSurfaceOp as Ai48Op,
  PersistedSurfaceRecord as Ai48Record,
  PersistedSurfaceData as Ai48SurfaceData,
} from './persistedSurface';

export function ai48Client(group: string) {
  const base = group === 'governance52' ? '/ai/governance' : group === 'qal22' ? '/ai/qal' : group === 'wbs21' ? '/pmo/wbs21' : `/ai/design48/${group}`;
  return persistedSurfaceClient(base, ['ai48', group]);
}
export type Ai48Client = PersistedSurfaceClient;
