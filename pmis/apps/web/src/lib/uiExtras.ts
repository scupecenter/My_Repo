import { useSyncExternalStore } from 'react';
import { setToggle, subscribeToggles, toggleOn } from './toggles';

/**
 * Small display features a person can switch off for themselves (Settings > Screens > Interface > "On this device"). UX-13 phase 4: kept in the profile (ui_prefs, with an organization default
 * and the admin lock), so no data and no permission is involved. Each feature adds its key here and one line of text in `ui.extra_*`.
 */
export const UI_EXTRAS = ['copy_link', 'skip_link', 'peek_keys', 'filter_folders', 'table_options'] as const;
export type UiExtra = (typeof UI_EXTRAS)[number];

export const getExtra = (k: UiExtra): boolean => toggleOn(k);
export function setExtra(k: UiExtra, on: boolean): void { setToggle(k, on); }
export function useExtra(k: UiExtra): boolean {
  return useSyncExternalStore(
    (cb) => { const off = subscribeToggles(cb); window.addEventListener('storage', cb); return () => { off(); window.removeEventListener('storage', cb); }; },
    () => getExtra(k), () => true);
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
