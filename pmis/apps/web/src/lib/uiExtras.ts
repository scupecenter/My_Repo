import { useSyncExternalStore } from 'react';
import { loadPref, savePref } from './localPref';

/**
 * Small display features. A System Admin sets the default for everyone and a person can still choose for their own device (Settings > Screens > Interface > "On this device"). The personal choice is stored on the device like the other view prefs,
 * so no data and no permission is involved. Each feature adds its key here and one line of text in `ui.extra_*`.
 */
export const UI_EXTRAS = ['copy_link', 'skip_link', 'peek_keys', 'filter_folders', 'table_options', 'remember_scroll', 'totals_row'] as const;
export type UiExtra = (typeof UI_EXTRAS)[number];

const subs = new Set<() => void>();
const notify = () => subs.forEach((f) => f());
const subscribe = (cb: () => void) => { subs.add(cb); window.addEventListener('storage', cb); return () => { subs.delete(cb); window.removeEventListener('storage', cb); }; };
const key = (k: UiExtra) => `pmis.extra.${k}`;

/**
 * The admin default (setting ui.comfort_defaults, migration 1622): Settings > Screens > Interface. A System Admin sets it for everyone. It is read once the person is signed in
 * (ComfortDefaultsSync in the shell). Until then, and when the server is not reachable, every switch is on.
 */
let adminDefaults: Partial<Record<UiExtra, boolean>> = {};
export function setAdminDefaults(v: Partial<Record<UiExtra, boolean>>): void {
  if (UI_EXTRAS.every((k) => adminDefaults[k] === v[k])) return;
  adminDefaults = { ...v };
  notify();
}
export const getAdminDefault = (k: UiExtra): boolean => adminDefaults[k] !== false;

/** The person's own choice for this device, or undefined when they have not chosen (then the admin default applies). */
export const getOwnExtra = (k: UiExtra): boolean | undefined => { const v = loadPref<boolean | null>(key(k), null); return typeof v === 'boolean' ? v : undefined; };
/** What is in force: the person's own choice when there is one, else the admin default, else on. */
export const getExtra = (k: UiExtra): boolean => getOwnExtra(k) ?? getAdminDefault(k);
export function setExtra(k: UiExtra, on: boolean): void { savePref(key(k), on); notify(); }
/** Gives the choice back to the admin default ("Use the default"). */
export function clearExtra(k: UiExtra): void { try { localStorage.removeItem(key(k)); } catch { /* ignore */ } notify(); }
export const UI_EXTRAS = ['copy_link', 'skip_link', 'peek_keys', 'filter_folders', 'table_options', 'chart_png', 'totals_row'] as const;
const key = (k: UiExtra) => `sham.extra.${k}`;
export const getExtra = (k: UiExtra): boolean => loadPref<boolean>(key(k), true);
export function setExtra(k: UiExtra, on: boolean): void { savePref(key(k), on); subs.forEach((f) => f()); }
export function useExtra(k: UiExtra): boolean {
  return useSyncExternalStore(subscribe, () => getExtra(k), () => true);
}
/** True when this device has its own choice for the switch. */
export function useOwnExtra(k: UiExtra): boolean {
  return useSyncExternalStore(subscribe, () => getOwnExtra(k) !== undefined, () => false);
}
/** The admin default for the switch (true until an admin turns it off). */
export function useAdminDefault(k: UiExtra): boolean {
  return useSyncExternalStore(subscribe, () => getAdminDefault(k), () => true);
}

/** Copies text to the clipboard; falls back to a hidden textarea where the clipboard API is missing (older webviews, plain http). */
export async function copyText(text: string): Promise<boolean> {
  try { if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(text); return true; } } catch { /* fall through */ }
  try {
    const ta = document.createElement('textarea');
    ta.value = text; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch { return false; }
}
