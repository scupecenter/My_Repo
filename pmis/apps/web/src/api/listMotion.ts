import { useUiFeatures } from './uiFeatures';

/** Contract 0.15.1069 (migration 1069): 0.15.1069: animation of list rows and cards and of counters (Settings > Screens > Interface). */
export interface UiListMotion { rows: boolean; counters: boolean }

/** The look before anything is saved (the seed of migration 1069). */
export const LIST_MOTION_SEED: UiListMotion = { rows: false, counters: false };

/** The setting, complete (the seed fills what the server did not send). */
export function useListMotionSettings(): UiListMotion {
  const d = (useUiFeatures() as unknown as { list_motion?: Partial<UiListMotion> }).list_motion;
  return { ...LIST_MOTION_SEED, ...d };
}
