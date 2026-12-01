import { useUiFeatures } from './uiFeatures';

/** Contract 0.15.1413 (migration 1411): row grouping on the register grid (Settings > Screens > Tables). Display only, default off. */
export interface UiGridGroups { enabled: boolean }

export const GRID_GROUPS_SEED: UiGridGroups = { enabled: false };

/** The setting, complete (the seed fills what the server did not send). */
export function useGridGroups(): UiGridGroups {
  const d = (useUiFeatures() as unknown as { grid_groups?: Partial<UiGridGroups> }).grid_groups;
  return { ...GRID_GROUPS_SEED, ...d };
}
