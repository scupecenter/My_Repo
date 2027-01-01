import { useEffect, useState } from 'react';
import { discardDraft, getDraft, saveDraft } from '@/api/views';
import { NAV } from '@/lib/navItems';
import { landingPath } from './landing';

/**
 * The page opened after sign-in and on "/" (work list N-082). A personal choice, kept on the server in the person's own draft store
 * (GET/PUT /me/drafts/form.viewpref.home-screen), the same mechanism as "where a record opens" (lib/openRecordPref): no new table or
 * endpoint, it follows the person to any device. Only a screen the person can open counts; anything else falls back to the role default
 * (landingPath). Saving the default discards the stored row.
 */
const KEY = 'form.viewpref.home-screen';
const TOUCH_AFTER_MS = 7 * 86_400_000;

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

let cache: { to: string | null } | null = null;
const listeners = new Set<(to: string | null) => void>();
const announce = (to: string | null) => { cache = { to }; listeners.forEach((f) => f(to)); };

async function pull(): Promise<string | null> {
  const d = await getDraft(KEY).catch((err: unknown) => { console.warn('[home-pref-load] failed:', err instanceof Error ? err.name : 'unknown'); return null; });
  const to = typeof d?.payload?.to === 'string' ? d.payload.to : null;
  if (d && Date.now() - Date.parse(d.saved_at) > TOUCH_AFTER_MS) void saveDraft(KEY, { to }, d.version).catch((err: unknown) => { console.warn('[home-pref-touch] failed:', err instanceof Error ? err.name : 'unknown'); return undefined; });
  return to;
}

/** [choice (null = role default), setter, ready]: `ready` turns true once the store has answered, so "/" waits for it once. */
export function useHomeScreen(): [string | null, (to: string | null) => void, boolean] {
  const [to, setTo] = useState<string | null>(cache?.to ?? null);
  const [ready, setReady] = useState(cache !== null);
  useEffect(() => {
    let live = true;
    const hear = (v: string | null) => { if (live) { setTo(v); setReady(true); } };
    listeners.add(hear);
    void pull().then(announce);
    return () => { live = false; listeners.delete(hear); };
  }, []);
  const set = (v: string | null) => {
    announce(v);
    if (v === null) void discardDraft(KEY).catch((err: unknown) => { console.warn('[home-pref-discard] failed:', err instanceof Error ? err.name : 'unknown'); return undefined; });
    else void getDraft(KEY).then((cur) => saveDraft(KEY, { to: v }, cur ? cur.version : null)).catch((err: unknown) => { console.warn('[home-pref-save] failed:', err instanceof Error ? err.name : 'unknown'); return undefined; });
  };
  return [to, set, ready];
}
