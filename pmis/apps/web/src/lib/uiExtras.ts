import { useSyncExternalStore } from 'react';
import { loadPref, savePref } from './localPref';
import { UI_EXTRA_DEFS, uiExtraKey } from './uiSettingsRegistry';

/**
 * Small display features a person can switch off for themselves (Settings > Screens > Interface > "On this device"). Stored on the device like the other view prefs,
 * so no data and no permission is involved. The list, the defaults and the storage keys come from the one interface
 * settings registry (lib/uiSettingsRegistry); each feature adds its entry there and one line of text in `ui.extra_*`.
 * Accessibility basics are not switchable extras: the skip link and the route announcer stay on for everyone, so
 * 'skip_link' is not offered in Settings and a stored off value from an older build is ignored. The key stays in
 * the type so existing callers keep compiling unchanged.
 */
export const UI_EXTRAS = UI_EXTRA_DEFS.map(uiExtraKey) as readonly string[];
export type UiExtra = string;

const subs = new Set<() => void>();
const defOf = (k: UiExtra) => UI_EXTRA_DEFS.find((d) => uiExtraKey(d) === k);
const key = (k: UiExtra) => `sham.extra.${k}`;
export const getExtra = (k: UiExtra): boolean => {
  if (k === 'skip_link') return true;
  const def = defOf(k);
  return loadPref<boolean>(key(k), def ? def.defaultValue === true : true);
};
export function setExtra(k: UiExtra, on: boolean): void { if (k === 'skip_link' || !defOf(k)) return; savePref(key(k), on); subs.forEach((f) => f()); }
export function useExtra(k: UiExtra): boolean {
  return useSyncExternalStore(
    (cb) => { subs.add(cb); window.addEventListener('storage', cb); return () => { subs.delete(cb); window.removeEventListener('storage', cb); }; },
    () => getExtra(k), () => getExtra(k));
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
