import { loadPref, savePref } from '@/lib/localPref';
import { applyMotion, currentMotion, type MotionPref } from '@/lib/motion';
import { clearExtra, getExtra, setExtra, UI_EXTRAS, type UiExtra } from '@/lib/uiExtras';

/**
 * Favourite UI profile (migration 0881): a named bundle of the person's own display choices. The profile holds the six comfort switches, the motion choice, the On-Air
 * celebration, card swipes, the menu icons-only and auto-hide choices and the site screen layout. Applying one writes the same browser keys the screens already read, so no screen changed.
 * Nothing here touches data, mail or a permission.
 */
export type ProfileValues = Partial<Record<UiExtra | 'celebrate' | 'swipe' | 'nav_icons' | 'nav_auto', boolean>> & { motion?: MotionPref; site_layout?: 'list' | 'row' | 'timeline' };

const BOOL_KEYS = { celebrate: 'pmis.celebrate', swipe: 'pmis.swipe', nav_icons: 'pmis.nav.icons', nav_auto: 'pmis.nav.auto' } as const;
export const PROFILE_BOOLS = Object.keys(BOOL_KEYS) as (keyof typeof BOOL_KEYS)[];
export const PROFILE_KEYS = [...UI_EXTRAS, ...PROFILE_BOOLS, 'motion', 'site_layout'] as const;
const LAYOUT_KEY = 'pmis.site.layout';
const SEEN_DEFAULT = 'pmis.profile.default_seen';
const SEEN_FAV = 'pmis.profile.fav_applied';

const own = (key: string): boolean | undefined => { const v = loadPref<boolean | null>(key, null); return typeof v === 'boolean' ? v : undefined; };

/** The display choices this browser has now (what a "Save as a profile" stores). A choice never made is left out, so a profile only holds what the person set. */
export function captureProfile(): ProfileValues {
  const v: ProfileValues = {};
  for (const k of UI_EXTRAS) v[k] = getExtra(k);
  for (const k of PROFILE_BOOLS) { const o = own(BOOL_KEYS[k]); if (o !== undefined) v[k] = o; }
  v.motion = currentMotion();
  const lay = loadPref<string>(LAYOUT_KEY, '');
  if (lay === 'list' || lay === 'row' || lay === 'timeline') v.site_layout = lay;
  return v;
}

/** The choices that differ from this browser's now, as a count. */
export function differsFrom(values: ProfileValues): number {
  const now = captureProfile();
  return PROFILE_KEYS.filter((k) => values[k] !== undefined && values[k] !== now[k]).length;
}

/** Writes the profile's choices into the browser. Returns true when something changed (the caller then reloads so every screen reads it fresh). */
export function applyProfile(values: ProfileValues): boolean {
  const before = JSON.stringify(captureProfile());
  for (const k of UI_EXTRAS) if (typeof values[k] === 'boolean') setExtra(k, values[k] as boolean);
  for (const k of PROFILE_BOOLS) if (typeof values[k] === 'boolean') savePref(BOOL_KEYS[k], values[k]);
  if (values.motion === 'auto' || values.motion === 'reduced') applyMotion(values.motion);
  if (values.site_layout) savePref(LAYOUT_KEY, values.site_layout);
  return JSON.stringify(captureProfile()) !== before;
}

/** Gives every choice back to the defaults (the admin default and the built-in ones). */
export function clearOwnChoices(): void {
  for (const k of UI_EXTRAS) clearExtra(k);
  for (const k of PROFILE_BOOLS) { try { localStorage.removeItem(BOOL_KEYS[k]); } catch { /* ignore */ } }
  applyMotion('auto');
  try { localStorage.removeItem(LAYOUT_KEY); } catch { /* ignore */ }
}

/**
 * Once per browser per admin default (by its version): fills the choices this device has not set yet from the admin default. A choice the person made is never changed.
 * Returns true when something was written. The six comfort switches follow the 0876 default and are not part of this.
 */
export function seedDefaultProfile(values: ProfileValues, version: number): boolean {
  if (loadPref<number>(SEEN_DEFAULT, 0) === version) return false;
  savePref(SEEN_DEFAULT, version);
  let changed = false;
  for (const k of PROFILE_BOOLS) if (typeof values[k] === 'boolean' && own(BOOL_KEYS[k]) === undefined) { savePref(BOOL_KEYS[k], values[k]); changed = true; }
  if (values.motion && localStorage.getItem('pmis.motion') === null) { applyMotion(values.motion); changed = true; }
  if (values.site_layout && !loadPref<string>(LAYOUT_KEY, '')) { savePref(LAYOUT_KEY, values.site_layout); changed = true; }
  return changed;
}

/** Once per browser tab session: the favourite profile is applied after sign-in. The marker holds the profile id and its last change, so a new save applies once more. */
export function favouriteDue(id: string, updatedAt: string): boolean {
  try {
    const mark = `${id}@${updatedAt}`;
    if (sessionStorage.getItem(SEEN_FAV) === mark) return false;
    sessionStorage.setItem(SEEN_FAV, mark);
    return true;
  } catch { return false; }
}
