import { useEffect, useState } from 'react';
import { discardDraft, getDraft, saveDraft } from '@/api/views';
import { useUiIdentity } from '@/api/settings';

/**
 * Where a register record opens when its row is clicked (decision V5): in the side drawer (the default) or on its own full page.
 * A personal choice, kept on the server in the person's own draft store (GET/PUT /me/drafts/form.viewpref.open-record), with the
 * same row security and the same limits as the remembered view of a screen: nothing here is a new table or a new endpoint, and the
 * choice follows the person to any device. Drafts expire after 30 days without a save, so a choice that is still in use is saved
 * again once a week (the same renewal the remembered view uses).
 *
 * K-1: the organization default (migration 10580, the `record_open` dimension of the appearance profile, Settings > Identity):
 * a person without a personal choice sees the organization default; without either, the drawer. The default is read from the
 * identity setting the Identity page already loads, so no new endpoint and no new query key.
 */
export type OpenRecordMode = 'drawer' | 'page';

const KEY = 'form.viewpref.open-record';
const TOUCH_AFTER_MS = 7 * 86_400_000;

let cache: OpenRecordMode | null = null;
const listeners = new Set<(m: OpenRecordMode) => void>();
const announce = (m: OpenRecordMode) => { cache = m; listeners.forEach((f) => f(m)); };

async function pull(): Promise<OpenRecordMode | null> {
  const d = await getDraft(KEY).catch(() => null);
  if (!d) return null;
  const mode: OpenRecordMode = d.payload?.mode === 'page' ? 'page' : 'drawer';
  if (Date.now() - Date.parse(d.saved_at) > TOUCH_AFTER_MS)
    void saveDraft(KEY, { mode }, d.version).catch(() => undefined);
  return mode;
}

/**
 * The person's current choice, and a setter that writes it. The drawer is the answer until the store has answered once (and when
 * it cannot be read), so a screen never waits on the preference before it can be used. Saving `drawer` discards the stored row:
 * the default needs no record. A person with no personal choice follows the organization default from Settings > Identity.
 */
export function useOpenRecordMode(): [OpenRecordMode, (m: OpenRecordMode) => void] {
  const org = useUiIdentity().data?.defaults?.record_open;
  const orgMode: OpenRecordMode = org === 'page' ? 'page' : 'drawer';
  const [mode, setMode] = useState<OpenRecordMode>(cache ?? orgMode);
  useEffect(() => {
    let live = true;
    const hear = (m: OpenRecordMode) => { if (live) setMode(m); };
    listeners.add(hear);
    void pull().then((personal) => { if (live) announce(personal ?? orgMode); });
    return () => { live = false; listeners.delete(hear); };
  }, [orgMode]);
  const set = (m: OpenRecordMode) => {
    announce(m);
    if (m === 'drawer') void discardDraft(KEY).catch(() => undefined);
    else void getDraft(KEY).then((cur) => saveDraft(KEY, { mode: m }, cur ? cur.version : null)).catch(() => undefined);
  };
  return [mode, set];
}
