import { useUiFeatures } from './uiFeatures';

/** Contract 0.15.3014 (migration 3014): the register grid menus (Settings > Screens > Tables). Display only. */
export interface UiGridMenus { sort: boolean; filter: boolean; totals: boolean }

/** The look before anything is saved (the seed of migration 3014); filter and totals take effect with their batches. */
export const GRID_MENUS_SEED: UiGridMenus = { sort: true, filter: true, totals: true };

/** The setting, complete (the seed fills what the server did not send). */
export function useGridMenus(): UiGridMenus {
  const d = (useUiFeatures() as unknown as { grid_menus?: Partial<UiGridMenus> }).grid_menus;
  return { ...GRID_MENUS_SEED, ...d };
}
