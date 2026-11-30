import { applyAppearance, savedAppearance, type ToggleKey } from './appearance';
import { loadPref, savePref } from './localPref';

/**
 * UX-13 phase 4: the small on/off display toggles live in the appearance frame (ui_prefs, organization defaults, admin lock; contract 0.15.1403).
 * The effective value comes from the server through the cached appearance; the old browser key is the fallback until /me has answered once. The key is
 * never moved or deleted automatically: it stays a read fallback and dual-write target until the person makes an explicit migration choice (phase 6).
 */
export const TOGGLE_LEGACY: Record<ToggleKey, string> = {
  celebrate: 'pmis.celebrate',
  swipe: 'pmis.swipe',
  availability: 'pmis.availability',
  role_meaning: 'pmis.roleMeaning',
  profile_preview: 'pmis.profilePreview',
  copy_link: 'pmis.extra.copy_link',
  skip_link: 'pmis.extra.skip_link',
  peek_keys: 'pmis.extra.peek_keys',
  filter_folders: 'pmis.extra.filter_folders',
  table_options: 'pmis.extra.table_options',
};

const subs = new Set<() => void>();
export const subscribeToggles = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
/** The appearance dimensions the web changes itself and sends to the profile: the toggles, the motion choice and the side menu style. */
export type PushKey = ToggleKey | 'motion' | 'menu_style';
let push: ((k: PushKey, value: string) => void) | null = null;
/** Set by the signed-in shell: sends a change to the profile. */
export const setTogglePush = (fn: ((k: PushKey, value: string) => void) | null) => { push = fn; };

/** Applies one appearance value at once on this device (the cached effective set), then sends it to the profile. */
export function setAppearancePref(k: PushKey, value: string): void {
  applyAppearance({ ...savedAppearance(), [k]: value } as Parameters<typeof applyAppearance>[0]);
  subs.forEach((f) => f());
  push?.(k, value);
}

/** The switch now: the server value (cached appearance), else this browser's old value, else on. */
export function toggleOn(k: ToggleKey): boolean {
  const v = (savedAppearance() as Record<string, string | undefined>)[k];
  if (v === 'on') return true;
  if (v === 'off') return false;
  return loadPref<boolean>(TOGGLE_LEGACY[k], true) !== false;
}

/** Changes the switch: at once on this device (cached appearance and the old key, a dual-write during the migration window), then on the server. */
export function setToggle(k: ToggleKey, on: boolean): void { savePref(TOGGLE_LEGACY[k], on); setAppearancePref(k, on ? 'on' : 'off'); }

/** The switches this browser still holds as off. Never sent automatically (the keys carry no user id); for the future explicit migration choice. */
export function legacyOffToggles(): ToggleKey[] {
  return (Object.keys(TOGGLE_LEGACY) as ToggleKey[]).filter((k) => loadPref<boolean>(TOGGLE_LEGACY[k], true) === false);
}
