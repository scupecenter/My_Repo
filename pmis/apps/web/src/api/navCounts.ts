import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { api } from './client';
import { usePollMs, useUiFeatures } from './uiFeatures';

/** Contract 0.15.1459 (migration 1459): the "new since your last visit" counters on the register menu items (Settings > Screens > Interface). Default off. */
export interface UiNavCounts { enabled: boolean }
export const NAV_COUNTS_SEED: UiNavCounts = { enabled: false };

function useNavCountsSetting(): UiNavCounts {
  const d = (useUiFeatures() as unknown as { nav_counts?: Partial<UiNavCounts> }).nav_counts;
  return { ...NAV_COUNTS_SEED, ...d };
}

/** Per register the caller may view: how many records changed since the caller last opened it. Read again every minute like the other menu counts. */
export function useRegisterNewCounts(): Record<string, number> {
  const on = useNavCountsSetting().enabled;
  const poll = usePollMs().menu;
  const q = useQuery({
    queryKey: ['register-new-counts'], enabled: on, refetchInterval: poll, refetchIntervalInBackground: false,
    queryFn: () => api.get<{ items: { register_key: string; count: number }[] }>('/registers/new-counts'),
  });
  return Object.fromEntries((q.data?.items ?? []).map((i) => [i.register_key, i.count]));
}

/** The caller opened a register: its counter clears. Does nothing while the setting is off. */
export function useMarkRegisterSeen(key: string): void {
  const on = useNavCountsSetting().enabled;
  const qc = useQueryClient();
  const m = useMutation({
    mutationFn: (k: string) => api.post<{ seen: boolean }>('/registers/new-counts/seen', { register_key: k }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['register-new-counts'] }); },
  });
  const { mutate } = m;
  useEffect(() => { if (on && key) mutate(key); }, [on, key, mutate]);
}
