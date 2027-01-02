import { persistedSurfaceClient, type PersistedSurfaceClient } from './persistedSurface';

export function plc28Client(group: string) {
  return persistedSurfaceClient('/pmo/plc-foundation', ['plc28', group]);
}
export type Plc28Client = PersistedSurfaceClient;
