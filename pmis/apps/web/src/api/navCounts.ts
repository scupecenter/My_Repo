import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './client';
import { usePollMs, useUiFeatures } from './uiFeatures';

/** Contract 0.15.1459 (migration 1459): the "new since your last visit" counters on the register menu items (Settings > Screens > Interface). Default off. */
export interface UiNavCounts { enabled: boolean }
export const NAV_COUNTS_SEED: UiNavCounts = { enabled: false };

export function useNavCountsSetting(): UiNavCounts {
  const d = (useUiFeatures() as unknown as { nav_counts?: Partial<UiNavCounts> }).nav_counts;
  return { ...NAV_COUNTS_SEED, ...d };
}

interface NewCountItem { register_key: string; count: number; seen_at: string | null }

function useNewCounts() {
  const on = useNavCountsSetting().enabled;
  const poll = usePollMs().menu;
  return useQuery({
    queryKey: ['register-new-counts'], enabled: on, refetchInterval: poll, refetchIntervalInBackground: false,
    queryFn: () => api.get<{ items: NewCountItem[] }>('/registers/new-counts'),
  });
}

/** Per register the caller may view: how many records changed since the caller last opened it. Read again every minute like the other menu counts. */
export function useRegisterNewCounts(): Record<string, number> {
  const q = useNewCounts();
  return Object.fromEntries((q.data?.items ?? []).map((i) => [i.register_key, i.count]));
}

/**
 * Item 27 (2026-12-01): the register list's new-count info — the count, the seen marker the row highlight compares against, and the
 * "mark all as seen" action. Opening the register no longer clears the counter; the button does (the caller reviews the changed rows first).
 */
export function useRegisterNewInfo(key: string): { count: number; seenAt: string | null; markAllSeen: () => void; pending: boolean } {
  const q = useNewCounts();
  const qc = useQueryClient();
  const m = useMutation({
    mutationFn: () => api.post<{ seen: boolean }>(`/registers/${key}/seen`, {}),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['register-new-counts'] }); },
  });
  const item = (q.data?.items ?? []).find((i) => i.register_key === key);
  return { count: item?.count ?? 0, seenAt: item?.seen_at ?? null, markAllSeen: () => m.mutate(), pending: m.isPending };
}
