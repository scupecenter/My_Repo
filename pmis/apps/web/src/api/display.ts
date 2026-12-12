import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './client';
import type { components } from './schema';
import { DISPLAY_SEED, type Display } from '@/lib/tablePrefs';
import { cleanPasteSettings, type PasteSettings } from '@/lib/pasteHeaders';

/** W8 item 4 (contract 0.15.64, migration 0148): the defaults of the Display menu, a general setting (Administration > Settings > Display). */
export type TableDisplaySetting = components['schemas']['TableDisplaySetting'];
/** N-059: the organization-wide default `select_all_max` (the most rows one select-all may take) rides with the Display defaults but is not a personal Display option. */
export type DisplayDefaults = Display & { select_all_max?: number };
export const SELECT_ALL_SEED = 2000;
/** The most rows one select-all may take on a register table (Settings > Screens > Tables); the seed while the setting loads. */
export function useSelectAllMax(): number {
  const q = useTableDisplaySetting();
  const n = (q.data?.defaults as { select_all_max?: number } | undefined)?.select_all_max;
  return typeof n === 'number' && n >= 100 ? n : SELECT_ALL_SEED;
}

export const useTableDisplaySetting = (enabled = true) =>
  useQuery({ queryKey: ['table-display'], enabled, staleTime: 300_000, retry: false, queryFn: () => api.get<TableDisplaySetting>('/settings/table-display') });

/** The defaults every site-data table starts from; the seed look while the setting loads or when it cannot be read. */
export function useTableDisplayDefaults(): Display {
  const q = useTableDisplaySetting();
  return q.data?.defaults ? { ...DISPLAY_SEED, ...q.data.defaults } : DISPLAY_SEED;
}

/** PUT /settings/table-display: a System Admin or an all-regions delegate of admin.settings, a reason and If-Match. */
export function useSaveTableDisplay() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { defaults: DisplayDefaults; reason: string; version: number }) => {
      // V8 (0.15.573): `colors` is a personal Layout-panel choice per screen, never an organisation default; the setting keeps its known keys
      const { colors, ...defaults } = v.defaults;
      void colors; // stripped above on purpose
      return api.put<TableDisplaySetting>('/settings/table-display', { version: v.version, body: { defaults, reason: v.reason } });
    },
    onSuccess: (r) => qc.setQueryData(['table-display'], r),
  });
}

/** C3-3 (migration 10424): the organisation paste settings, riding the Display defaults; the seed while they load. */
export function usePasteSettings(): PasteSettings {
  const q = useTableDisplaySetting();
  return cleanPasteSettings(q.data?.defaults);
}
