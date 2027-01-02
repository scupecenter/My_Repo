import { loadPref } from './localPref';

/** UX-13 phase 3: the recent filters of a list screen are kept on the server as kind `recent_filters.<screen>`; the browser key is the legacy store. */
export const recentKind = (screen: string) => `recent_filters.${screen}`;
export const recentLegacyKey = (screen: string) => `pmis.recentfilters.${screen}`;
const HEAD = 'pmis.recentfilters.';

/** The recent filters this browser still holds, by server kind; only non-empty lists. */
export function legacyRecentFilters(): Record<string, unknown[]> {
  const out: Record<string, unknown[]> = {};
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k || !k.startsWith(HEAD) || k.length === HEAD.length) continue;
      const v = loadPref<unknown>(k, []);
      if (Array.isArray(v) && v.length) out[recentKind(k.slice(HEAD.length))] = v;
    }
  } catch { /* storage blocked */ }
  return out;
}
