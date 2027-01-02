import { useEffect, useState } from 'react';
import { discardDraft, getDraft, saveDraft } from '@/api/views';

/**
 * The sections a person starred on the Settings start page (variant B). A personal list kept on the server in the person's own draft store
 * (GET/PUT /me/drafts/form.viewpref.settings-stars), like the remembered record mode: no new table or endpoint, and the stars follow the person to any
 * device. An empty list discards the stored row. Entries are section ids such as `sla/rules`.
 */
const KEY = 'form.viewpref.settings-stars';
const MAX = 12;

let cache: string[] | null = null;
const listeners = new Set<(s: string[]) => void>();
const announce = (s: string[]) => { cache = s; listeners.forEach((f) => f(s)); };
const clean = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && /^[a-z0-9-]+(\/[a-z0-9-]+)?$/.test(x)).slice(0, MAX) : []);

export function useSettingsStars(): [string[], (id: string) => void] {
  const [stars, setStars] = useState<string[]>(cache ?? []);
  useEffect(() => {
    let live = true;
    const hear = (s: string[]) => { if (live) setStars(s); };
    listeners.add(hear);
    void getDraft(KEY).then((d) => announce(clean(d?.payload?.stars))).catch((err: unknown) => { console.warn('[p1] swallowed error in settingsStars.ts:', err instanceof Error ? err.name : 'unknown'); return undefined; });
    return () => { live = false; listeners.delete(hear); };
  }, []);
  const toggle = (id: string) => {
    const cur = cache ?? stars;
    const next = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id].slice(-MAX);
    announce(next);
    if (next.length === 0) void discardDraft(KEY).catch((err: unknown) => { console.warn('[p1] swallowed error in settingsStars.ts:', err instanceof Error ? err.name : 'unknown'); return undefined; });
    else void getDraft(KEY).then((d) => saveDraft(KEY, { stars: next }, d ? d.version : null)).catch((err: unknown) => { console.warn('[p1] swallowed error in settingsStars.ts:', err instanceof Error ? err.name : 'unknown'); return undefined; });
  };
  return [stars, toggle];
}
