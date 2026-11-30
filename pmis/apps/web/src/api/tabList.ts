import { useUiFeatures } from './uiFeatures';

/** Contract 0.15.1058 (migration 1058): arrow keys inside tab strips (Settings > Screens > Interface). */
export interface UiTabList { arrow_keys: boolean }

/** The look before anything is saved (the seed of migration 1058). */
export const TAB_LIST_SEED: UiTabList = { arrow_keys: false };

/** The setting, complete (the seed fills what the server did not send). */
export function useTabListSettings(): UiTabList {
  const d = (useUiFeatures() as unknown as { tab_list?: Partial<UiTabList> }).tab_list;
  return { ...TAB_LIST_SEED, ...d };
}
