import { useUiFeatures } from './uiFeatures';

/** Contract 0.15.1075 (migration 1075): DB-P14: keyboard navigation between dashboard cards and a still dashboard (Settings > Screens > Dashboard). */
export interface UiDashKeyboard { card_keys: boolean; still: boolean }

/** The look before anything is saved (the seed of migration 1075). */
export const DASH_KEYBOARD_SEED: UiDashKeyboard = { card_keys: false, still: false };

/** The setting, complete (the seed fills what the server did not send). */
export function useDashKeyboardSettings(): UiDashKeyboard {
  const d = (useUiFeatures() as unknown as { dash_keyboard?: Partial<UiDashKeyboard> }).dash_keyboard;
  return { ...DASH_KEYBOARD_SEED, ...d };
}
