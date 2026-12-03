import { useUiFeatures } from './uiFeatures';

/** Contract 0.15.1074 (migration 1074): DB-P10: one Compare with period for all dashboard cards (Settings > Screens > Dashboard). */
export interface UiDashCompareAll { all_cards: boolean; remember: boolean }

/** The look before anything is saved (the seed of migration 1074). */
export const DASH_COMPARE_ALL_SEED: UiDashCompareAll = { all_cards: false, remember: false };

/** The setting, complete (the seed fills what the server did not send). */
export function useDashCompareAllSettings(): UiDashCompareAll {
  const d = (useUiFeatures() as unknown as { dash_compare_all?: Partial<UiDashCompareAll> }).dash_compare_all;
  return { ...DASH_COMPARE_ALL_SEED, ...d };
}
