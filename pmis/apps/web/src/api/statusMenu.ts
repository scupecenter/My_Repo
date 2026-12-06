import { useUiFeatures } from './uiFeatures';

/** Contract 0.15.1059 (migration 1059): 0.15.1059: the status chip of a register row opens the transitions its workflow allows (Settings > Screens > Interface). */
export interface UiStatusMenu { enabled: boolean }

/** The look before anything is saved (the seed of migration 1059). */
export const STATUS_MENU_SEED: UiStatusMenu = { enabled: false };

/** The setting, complete (the seed fills what the server did not send). */
export function useStatusMenuSettings(): UiStatusMenu {
  const d = (useUiFeatures() as unknown as { status_menu?: Partial<UiStatusMenu> }).status_menu;
  return { ...STATUS_MENU_SEED, ...d };
}
