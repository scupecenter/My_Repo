import { useEffect, useRef } from 'react';
import { api, ApiError } from '@/api/client';
import { useMyProfile, useUpdateMyProfile } from '@/api/profile';
import { dropLegacyNotes } from '@/lib/cardNotes';
import { loadPref } from '@/lib/localPref';
import { recentLegacyKey } from '@/lib/recentFilters';
import { sanitizeUiNav } from '@/lib/sidebarPrefs';
import { TOGGLE_LEGACY } from '@/lib/toggles';
import type { ToggleKey } from '@/lib/appearance';

const rm = (k: string) => { try { localStorage.removeItem(k); } catch { /* storage blocked */ } };

/**
 * UX-13 phase 5: moves the three duplicate browser keys to the profile once, then removes every browser copy the server now holds.
 *  - `pmis.motion` -> the `motion` appearance dimension; `pmis.nav.icons` -> `menu_style` rail or default; `pmis.nav.auto` -> `sidebar.mode`.
 *    A value the profile already has is never overwritten; a refusal by the administrator's personal-choice lock still removes the old key.
 *  - Card notes, table preferences, record memory, recent filters and display toggles: a browser key is removed only when the server answers with that
 *    same item. Anything the server does not hold yet stays and is moved by its own import. Nothing is removed on a network error.
 * Runs once per page load. Renders nothing.
 */
export function LegacySync({ userId }: { userId: string }) {
  const q = useMyProfile();
  const save = useUpdateMyProfile();
  const done = useRef<string | null>(null);

  useEffect(() => {
    if (!q.isSuccess || done.current === userId) return;
    done.current = userId;
    const own = (q.data.ui_prefs ?? {}) as Record<string, unknown>;
    const side = sanitizeUiNav((own.sidebar ?? {}) as never);
    void (async () => {
      // 1. the duplicates
      const patch: Record<string, unknown> = {};
      if (loadPref<string | null>('pmis.motion', null) === 'reduced' && own.motion === undefined) patch.motion = 'reduced';
      const icons = loadPref<boolean | null>('pmis.nav.icons', null);
      if (icons !== null && own.menu_style === undefined) patch.menu_style = icons ? 'rail' : 'default';
      const auto = loadPref<boolean | null>('pmis.nav.auto', null);
      if (auto !== null && !side.mode) patch.sidebar = { ...side, mode: auto ? 'autohide' : 'pinned' };
      let drop = true;
      if (Object.keys(patch).length) {
        try { await save.mutateAsync({ version: q.data.version, patch: { ui_prefs: patch as never } }); }
        catch (e) { drop = e instanceof ApiError && e.status === 403; }
      }
      if (drop) ['pmis.motion', 'pmis.nav.icons', 'pmis.nav.auto'].forEach(rm);

      // 2. the display toggles the profile holds
      for (const k of Object.keys(TOGGLE_LEGACY) as ToggleKey[]) if (own[k] !== undefined) rm(TOGGLE_LEGACY[k]);

      // 3. what the server answers with, item by item
      try {
        const notes = (await api.get<{ notes: Record<string, unknown> }>('/me/dashboard-card-notes')).notes;
        dropLegacyNotes(userId, notes);
        const tp = (await api.get<{ prefs: Record<string, unknown> }>('/me/table-prefs')).prefs;
        for (const screen of Object.keys(tp)) rm(`pmis.table.${screen}.${userId}`);
        const mem = (await api.get<{ data: Record<string, unknown> }>('/me/memory')).data;
        if (mem.records) ['pmis.records.pins', 'pmis.records.recent', 'pmis.records.seen'].forEach(rm);
        for (const kind of Object.keys(mem)) if (kind.startsWith('recent_filters.')) rm(recentLegacyKey(kind.slice('recent_filters.'.length)));
      } catch { /* offline or refused: keep the browser copies */ }
    })();
  }, [q.isSuccess, q.data, userId]); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}
