import { useEffect, useState } from 'react';
import { discardDraft, getDraft, saveDraft } from '@/api/views';
import { NAV } from '@/lib/navItems';
import { discardDraft, getDraft } from '@/api/views';
import { useMyProfile, useUpdateMyProfile } from '@/api/profile';
import { NAV } from '@/components/navItems';
import type { components } from '@/api/schema';
import { landingPath } from './landing';

/**
 * The page opened after sign-in and on "/" (work list N-082; settings deep review item 20, migration 4071). An appearance dimension
 * (`home_screen` of ui_prefs): the person's own choice first, then the organization default (Settings > Identity), then the role home —
 * the same merge, lock and audit as every appearance dimension, and it follows the person to any device. A choice made before, in the
 * person's own draft store (`form.viewpref.home-screen`), is still honored until the next save, which also discards that stored row.
 * Only a screen the person can open counts; anything else falls back to the role default (landingPath).
 */
const LEGACY_KEY = 'form.viewpref.home-screen';

/** The route of a navigation key (`default` and unknown keys have none). */
const keyRoute = (key: string | null | undefined): string | null =>
  key && key !== 'default' ? (NAV.find((n) => n.key === key)?.to ?? null) : null;

/** The route to open: the chosen screen when its key is in the person's menu, else the role default. */
export function homePath(pref: string | null | undefined, nav: readonly string[] | null | undefined): string {
  const item = pref ? NAV.find((n) => n.to === pref) : undefined;
  return item && (nav ?? []).includes(item.key) ? item.to : landingPath(nav);
}

/** The screens a person may choose from: the ones in their menu that open on a plain route. */
export function homeChoices(nav: readonly string[] | null | undefined): { key: string; to: string }[] {
  const keys = new Set(nav ?? []);
  return NAV.filter((n) => keys.has(n.key) && !n.to.includes(':')).map((n) => ({ key: n.key, to: n.to }));
}

/** Resolves the landing route: the person's own dimension, then the former draft-store choice, then the organization default, else null (the role home). */
export function homePrefRoute(own: string | null | undefined, legacy: string | null | undefined, orgDefault: string | null | undefined): string | null {
  return keyRoute(own) ?? (legacy ?? null) ?? keyRoute(orgDefault);
}

/** [choice (route, null = role default), setter, ready]: `ready` turns true once the profile and the legacy store have answered, so "/" waits once. */
export function useHomeScreen(): [string | null, (to: string | null) => void, boolean] {
  const me = useMyProfile();
  const update = useUpdateMyProfile();
  const [legacy, setLegacy] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    void getDraft(LEGACY_KEY)
      .then((d) => { if (live) setLegacy(typeof d?.payload?.to === 'string' ? d.payload.to : null); })
      .catch(() => { if (live) setLegacy(null); });
    return () => { live = false; };
  }, []);
  const p = me.data;
  const own = p?.ui_prefs?.home_screen;
  const orgDefault = p?.appearance?.home_screen;
  const to = p && legacy !== undefined ? homePrefRoute(own, legacy, orgDefault) : null;
  const set = (v: string | null) => {
    if (!p) return;
    const key = v ? (NAV.find((n) => n.to === v)?.key ?? null) : null;
    const ui = { ...(p.ui_prefs ?? {}), home_screen: (key ?? 'default') as components['schemas']['UiPrefs']['home_screen'] };
    void update.mutateAsync({ version: p.version, patch: { ui_prefs: ui } }).catch((err) => { console.warn('homePref.ts: operation failed, using fallback', err instanceof Error ? err.name : 'error'); return undefined; });
    void discardDraft(LEGACY_KEY).catch((err) => { console.warn('homePref.ts: operation failed, using fallback', err instanceof Error ? err.name : 'error'); return undefined; });
  };
  return [to, set, p !== undefined && legacy !== undefined];
}
