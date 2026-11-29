import { useUiFeatures } from './uiFeatures';

/** Contract 0.15.1047 (migration 1047): the view switch shared by the calendars and the register tabs (Settings > Screens > View switch). */
export const CALENDAR_VIEWS = ['month', 'week', 'day', 'agenda'] as const;
export type CalendarViewName = (typeof CALENDAR_VIEWS)[number];
export interface UiViewSwitch { calendar_default: CalendarViewName; remember: boolean }

/** The look before anything is saved (the seed of migration 1047). */
export const VIEW_SWITCH_SEED: UiViewSwitch = { calendar_default: 'month', remember: false };

/** The setting, complete (the seed fills what the server did not send). */
export function useViewSwitchSettings(): UiViewSwitch {
  const d = (useUiFeatures() as unknown as { view_switch?: Partial<UiViewSwitch> }).view_switch;
  return { ...VIEW_SWITCH_SEED, ...d };
}

const key = (id: string) => `pmis.view.${id}`;
/** The view a person last chose on a screen of this device (only read when Settings turns "remember" on). */
export function rememberedView<T extends string>(id: string, allowed: readonly T[]): T | null {
  try { const v = localStorage.getItem(key(id)); return v && (allowed as readonly string[]).includes(v) ? (v as T) : null; } catch { return null; }
}
export function rememberView(id: string, value: string): void {
  try { localStorage.setItem(key(id), value); } catch { /* storage may be blocked: the choice then lasts only for this visit */ }
}
