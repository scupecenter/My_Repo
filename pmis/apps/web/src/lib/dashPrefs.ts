import { useCallback, useSyncExternalStore } from 'react';
import { loadPref, savePref } from './localPref';

/**
 * The reader's own view settings of the Dashboard (DB-P1 density, DB-P2 number size, ...). Kept in this browser like the other view
 * preferences (lib/localPref.ts): they change how the Dashboard looks for this person only, never what any card counts or who can see it.
 */
export const DASH_DENSITIES = ['comfortable', 'compact'] as const;
export type DashDensity = (typeof DASH_DENSITIES)[number];

/** DB-P2: the size of the big numbers (the headline figures of the cards). */
export const DASH_NUMBER_SIZES = ['standard', 'large', 'xlarge'] as const;
export type DashNumberSize = (typeof DASH_NUMBER_SIZES)[number];

export type DashPrefs = { density: DashDensity; number_size: DashNumberSize };
export const DASH_PREF_DEFAULTS: DashPrefs = { density: 'comfortable', number_size: 'standard' };
const KEY = 'dash.prefs';
const listeners = new Set<() => void>();
let cache: { raw: string | null; value: DashPrefs } | null = null;

export function sanitizeDashPrefs(raw: unknown): DashPrefs {
  const r = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  return {
    density: (DASH_DENSITIES as readonly unknown[]).includes(r.density) ? (r.density as DashDensity) : DASH_PREF_DEFAULTS.density,
    number_size: (DASH_NUMBER_SIZES as readonly unknown[]).includes(r.number_size) ? (r.number_size as DashNumberSize) : DASH_PREF_DEFAULTS.number_size,
  };
}

function read(): DashPrefs {
  let raw: string | null = null;
  try { raw = localStorage.getItem(KEY); } catch { /* blocked */ }
  if (cache && cache.raw === raw) return cache.value;
  cache = { raw, value: sanitizeDashPrefs(loadPref<unknown>(KEY, {})) };
  return cache.value;
}

export function setDashPrefs(patch: Partial<DashPrefs>): void {
  savePref(KEY, { ...read(), ...patch });
  cache = null;
  listeners.forEach((l) => l());
}
export const resetDashPrefs = () => { savePref(KEY, DASH_PREF_DEFAULTS); cache = null; listeners.forEach((l) => l()); };

/** The current settings, the setter for one or more of them, and the reset to the defaults. */
export function useDashPrefs() {
  const prefs = useSyncExternalStore((cb) => { listeners.add(cb); return () => { listeners.delete(cb); }; }, read, () => DASH_PREF_DEFAULTS);
  const set = useCallback((p: Partial<DashPrefs>) => setDashPrefs(p), []);
  return { prefs, set, reset: resetDashPrefs };
}
