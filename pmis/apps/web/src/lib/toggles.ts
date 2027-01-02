import { applyAppearance, savedAppearance, type ToggleKey } from './appearance';
import { loadPref } from './localPref';

/**
 * UX-13 phase 4: the small on/off display toggles live in the appearance frame (ui_prefs, organization defaults, admin lock; contract 0.15.1403).
 * The effective value comes from the server through the cached appearance (default on until /me has answered). Phase 6 hardening (shared-browser
 * isolation): the old browser keys are read ONLY by the explicit migration choice (legacyOffToggles) and written by nothing - they carry no user id,
 * so a fallback read or a dual-write would expose one account's switches to another account on the same browser. They wait, untouched, for the
 * explicit migration choice (phase 6); deletion stays a separate deferred decision.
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

/** The switch now: the server value (cached appearance), else on. The old browser key is never a fallback (see the header). */
export function toggleOn(k: ToggleKey): boolean {
  const v = (savedAppearance() as Record<string, string | undefined>)[k];
  return v !== 'off';
}

/** Changes the switch: at once on this device (cached appearance), then on the server. The old browser key is not written (see the header). */
export function setToggle(k: ToggleKey, on: boolean): void { setAppearancePref(k, on ? 'on' : 'off'); }

/** The switches this browser still holds as off. Read ONLY by the explicit migration choice (phase 6); never sent automatically and never read for state. */
export function legacyOffToggles(): ToggleKey[] {
  return (Object.keys(TOGGLE_LEGACY) as ToggleKey[]).filter((k) => loadPref<boolean>(TOGGLE_LEGACY[k], true) === false);
}
