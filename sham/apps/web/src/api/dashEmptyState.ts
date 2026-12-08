import { useUiFeatures } from './uiFeatures';

/** Contract 0.15.1072 (migration 1072): DB-P13: a clear empty state on the dashboard and not available shown apart from zero (Settings > Screens > Dashboard). */
export interface UiDashEmptyState { na_label: boolean; empty_actions: boolean }

/** The look before anything is saved (the seed of migration 1072). */
export const DASH_EMPTY_STATE_SEED: UiDashEmptyState = { na_label: false, empty_actions: false };

/** The setting, complete (the seed fills what the server did not send). */
export function useDashEmptyStateSettings(): UiDashEmptyState {
  const d = (useUiFeatures() as unknown as { dash_empty_state?: Partial<UiDashEmptyState> }).dash_empty_state;
  return { ...DASH_EMPTY_STATE_SEED, ...d };
}
