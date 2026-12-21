import { useUiFeatures } from './uiFeatures';

/** Contract 0.15.1068 (migration 1068): 0.15.1068: hover quick actions on a list row and key C for a new row (Settings > Screens > Interface). */
export interface UiRowQuick { hover_actions: boolean; add_key: boolean }

/** The look before anything is saved (the seed of migration 1068). */
export const ROW_QUICK_SEED: UiRowQuick = { hover_actions: false, add_key: false };

/** The setting, complete (the seed fills what the server did not send). */
export function useRowQuickSettings(): UiRowQuick {
  const d = (useUiFeatures() as unknown as { row_quick?: Partial<UiRowQuick> }).row_quick;
  return { ...ROW_QUICK_SEED, ...d };
}
