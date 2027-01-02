import { useSyncExternalStore } from 'react';
import { loadPref, savePref } from './localPref';

/**
 * Small display features a person can switch off for themselves (Settings > Screens > Interface > "On this device"). Stored on the device like the other view prefs,
 * so no data and no permission is involved. Each feature adds its key here and one line of text in `ui.extra_*`.
 */
export const UI_EXTRAS = ['copy_link', 'skip_link', 'peek_keys', 'filter_folders', 'table_options', 'chart_png', 'chart_polish', 'view_chips', 'cell_history', 'health_chip', 'totals_row'] as const;
export const UI_EXTRAS = ['copy_link', 'skip_link', 'peek_keys', 'filter_folders', 'table_options', 'last_updated', 'relative_due', 'totals_row', 'private_notes'] as const;
export type UiExtra = (typeof UI_EXTRAS)[number];

const subs = new Set<() => void>();
const key = (k: UiExtra) => `workspace.extra.${k}`;
/** Features that stay off until the person switches them on (new options are OFF by default). */
const OFF_BY_DEFAULT: readonly UiExtra[] = ['chart_polish', 'view_chips', 'cell_history', 'health_chip'];
export const getExtra = (k: UiExtra): boolean => loadPref<boolean>(key(k), !OFF_BY_DEFAULT.includes(k));
export function setExtra(k: UiExtra, on: boolean): void { savePref(key(k), on); subs.forEach((f) => f()); }
export function useExtra(k: UiExtra): boolean {
  return useSyncExternalStore(
    (cb) => { subs.add(cb); window.addEventListener('storage', cb); return () => { subs.delete(cb); window.removeEventListener('storage', cb); }; },
    () => getExtra(k), () => !OFF_BY_DEFAULT.includes(k));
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
