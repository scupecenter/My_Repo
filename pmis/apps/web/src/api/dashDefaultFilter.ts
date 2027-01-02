import { useUiFeatures } from './uiFeatures';

/** Contract 0.15.1073 (migration 1073): DB-P9: a default filter per user on the dashboard (Settings > Screens > Dashboard). */
export interface UiDashDefaultFilter { enabled: boolean; banner: boolean }

/** The look before anything is saved (the seed of migration 1073). */
export const DASH_DEFAULT_FILTER_SEED: UiDashDefaultFilter = { enabled: false, banner: true };

/** The setting, complete (the seed fills what the server did not send). */
export function useDashDefaultFilterSettings(): UiDashDefaultFilter {
  const d = (useUiFeatures() as unknown as { dash_default_filter?: Partial<UiDashDefaultFilter> }).dash_default_filter;
  return { ...DASH_DEFAULT_FILTER_SEED, ...d };
}
