import { useQueries } from '@tanstack/react-query';
import { api } from '@/api/client';
import { usePinList } from '@/api/pins';
import type { SavedView } from '@/api/views';
import { parseViewPin } from '@/lib/pinKeys';
import { targetOf } from '@/pages/dashboardPins';

export type PinnedView = { id: string; name: string; screen_key: string; path: string };

/**
 * Pin item 3: the saved views pinned into the menu (view.<id> keys of the profile pin list), each resolved through its own read, in the pin order. A view
 * the caller can no longer read (the read 404s, like a dashboard pin of an unreadable view) and a view of a screen with no page here drop out of the
 * list. Nothing new is stored: the pin is a key of the same 20-pin profile list the menu favourites use.
 */
export function usePinnedViewList(): { views: PinnedView[]; ready: boolean } {
  const { pins, ready } = usePinList();
  const ids = pins.flatMap((k) => { const id = parseViewPin(k); return id ? [id] : []; });
  const qs = useQueries({
    queries: ids.map((id) => ({ queryKey: ['saved-view', id] as const, staleTime: 60_000, retry: false, queryFn: () => api.get<SavedView>(`/saved-views/${id}`) })),
  });
  const views = ids.flatMap((id, i) => {
    const d = qs[i]?.data;
    if (!d) return [];
    const path = targetOf(d).path;
    return path ? [{ id, name: d.name, screen_key: d.screen_key as string, path }] : [];
  });
  return { views, ready };
}
