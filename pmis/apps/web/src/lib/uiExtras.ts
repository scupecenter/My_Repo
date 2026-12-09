import { useSyncExternalStore } from 'react';
import { loadPref, savePref } from './localPref';

/**
 * Small display features. A System Admin sets the default for everyone and a person can still choose for their own device (Settings > Screens > Interface > "On this device"). The personal choice is stored on the device like the other view prefs,
 * so no data and no permission is involved. Each feature adds its key here and one line of text in `ui.extra_*`.
 */
export const UI_EXTRAS = ['copy_link', 'skip_link', 'peek_keys', 'filter_folders', 'table_options', 'totals_row', 'remember_scroll', 'storage', 'boolean', 'chart_png'];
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
