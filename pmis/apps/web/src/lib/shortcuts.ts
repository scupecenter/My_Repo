/** Keyboard shortcuts (navigation only: a route that the person may not open still refuses them itself). */
import { loadPref, savePref } from './localPref';
export const GO_KEYS: Record<string, string> = {
  d: '/dashboard',
  s: '/sites',
  w: '/my-work',
  a: '/approvals',
  i: '/inbox',
  m: '/messages',
  l: '/workload',
  r: '/status-updates',
};

/** True when the key press comes from a field where the person is typing. */
export function isTyping(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null;
  if (!el || !el.tagName) return false;
  return el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName)
    || ['combobox', 'listbox', 'option'].includes(el.getAttribute('role') ?? '');
}

/** Pure state step of the "g then key" sequence: returns the route to open, or null. */
export function goTarget(prev: string | null, key: string): { next: string | null; to: string | null } {
  if (prev === 'g') return { next: null, to: GO_KEYS[key.toLowerCase()] ?? null };
  return { next: key === 'g' ? 'g' : null, to: null };
}

/** QAL command-bar / Ask shortcuts: Ctrl/Cmd+<paletteKey> opens search+commands, Ctrl/Cmd+Shift+<askKey> opens Ask.
 *  Personal, stored locally like other view prefs; can be disabled or rebound to another letter/digit. Physical key
 *  codes are matched, so the shortcut works on an Arabic keyboard layout too. 'b' is reserved (sidebar rail). */
export interface ShortcutPrefs { enabled: boolean; paletteKey: string; askKey: string }
const SHORTCUT_PREFS_KEY = 'workspace.shortcutPrefs';
const DEFAULT_SHORTCUT_PREFS: ShortcutPrefs = { enabled: true, paletteKey: 'k', askKey: 'k' };
const RESERVED_KEYS = new Set(['b']);
export function validShortcutKey(k: string): boolean { return /^[a-z0-9]$/.test(k) && !RESERVED_KEYS.has(k); }
export function loadShortcutPrefs(): ShortcutPrefs {
  const p = loadPref<Partial<ShortcutPrefs>>(SHORTCUT_PREFS_KEY, {});
  return {
    enabled: p.enabled !== false,
    paletteKey: validShortcutKey(String(p.paletteKey ?? '')) ? String(p.paletteKey) : DEFAULT_SHORTCUT_PREFS.paletteKey,
    askKey: validShortcutKey(String(p.askKey ?? '')) ? String(p.askKey) : DEFAULT_SHORTCUT_PREFS.askKey,
  };
}
export function saveShortcutPrefs(p: ShortcutPrefs): void { savePref(SHORTCUT_PREFS_KEY, p); }
/** True when the press is Ctrl/Cmd (+Shift when asked) with the bound physical key; never during IME composition. */
export function matchesModShortcut(e: KeyboardEvent, key: string, shift: boolean): boolean {
  if (e.isComposing || e.altKey || !(e.ctrlKey || e.metaKey) || e.shiftKey !== shift) return false;
  const code = /^[a-z]$/.test(key) ? `Key${key.toUpperCase()}` : `Digit${key}`;
  return e.code === code || e.key.toLowerCase() === key;
}
