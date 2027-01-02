import { persistedSurfaceClient, type PersistedSurfaceClient } from './persistedSurface';

export function plc15Client(group: string) {
  return persistedSurfaceClient('/pmo/plc-surfaces', ['plc15', group]);
}
export type Plc15Client = PersistedSurfaceClient;
