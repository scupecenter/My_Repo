import { useMe } from '@/api/hooks';
import { useUpdateMyProfile } from '@/api/profile';
import type { components } from '@/api/schema';

/**
 * The last saved view used on each screen (the columns-and-direct-edit plan, P2 table basics; migration 9532, contract 0.15.9532).
 * The choice saves in the profile (ui_prefs.views), so it follows the user to every device. On open a screen applies, in order:
 * the view or filters of the link, the default saved view (0.15.582), this preference, then the plain List.
 */
export type UiViewPrefs = components['schemas']['UiViewPrefs'];

const SCREEN = /^[a-z][a-z0-9_-]{1,80}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Keeps only well-formed screen -> view pairs (server data is already checked; this guards older cached copies). */
export function sanitizeViewPrefs(raw: unknown): UiViewPrefs {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (SCREEN.test(k) && typeof v === 'string' && UUID.test(v)) out[k] = v;
    if (Object.keys(out).length >= 200) break;
  }
  return out;
}

/** The last used view of each screen, and a writer for one screen (null clears it). */
export function useLastUsedViews(): { lastUsed: UiViewPrefs; remember: (screen: string, viewId: string | null) => void; ready: boolean } {
  const me = useMe(true);
  const update = useUpdateMyProfile();
  const lastUsed = sanitizeViewPrefs(me.data?.user.ui_prefs?.views ?? {});
  const remember = (screen: string, viewId: string | null) => {
    const v = me.data?.user.version;
    if (v === undefined) return;
    const next = { ...lastUsed };
    if (viewId) next[screen] = viewId; else delete next[screen];
    update.mutate({ version: Number(v), patch: { ui_prefs: { views: next } } });
  };
  return { lastUsed, remember, ready: me.data !== undefined };
}
