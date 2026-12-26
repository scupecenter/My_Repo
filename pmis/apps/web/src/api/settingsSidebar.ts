import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './client';
import type { SettingsSidebarPrefs } from '../../../../packages/contracts/src/shared/ui-pref-options';

export type { SettingsSidebarPrefs };
export { sanitizeSettingsSidebar } from '../../../../packages/contracts/src/shared/ui-pref-options';

/**
 * C2-9: the settings sidebar state (collapse, reading position, last section) in users.ui_prefs
 * (PUT /settings/ui-prefs), so it follows the user across devices. No new migration.
 */
interface SettingsSidebarState { settings_sidebar: SettingsSidebarPrefs; version: number }

const KEY = ['settings-ui-prefs'] as const;

export const useSettingsSidebar = () =>
  useQuery({
    queryKey: KEY,
    retry: false,
    queryFn: () => api.get<SettingsSidebarState>('/settings/ui-prefs'),
  });

export const useSaveSettingsSidebar = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { version: number; settings_sidebar: SettingsSidebarPrefs }) =>
      api.put<SettingsSidebarState>('/settings/ui-prefs', { body: { settings_sidebar: input.settings_sidebar }, version: input.version }),
    onSuccess: (data) => qc.setQueryData(KEY, data),
  });
};

/** Folds or unfolds one group, keeping the list de-duplicated. */
export function toggleCollapsed(collapsed: string[] | undefined, id: string): string[] {
  const list = collapsed ?? [];
  return list.includes(id) ? list.filter((x) => x !== id) : [...list, id];
}

/** Marks one section read (most recent first, at most 500 kept). */
export function markSectionRead(read: string[] | undefined, id: string): string[] {
  return [id, ...(read ?? []).filter((x) => x !== id)].slice(0, 500);
}

/**
 * The home section, or null for the default home. A hidden last section falls back to the default home:
 * the caller passes whether the section is visible to this role.
 */
export function resolveSettingsHome(prefs: SettingsSidebarPrefs | undefined, isAllowed: (id: string) => boolean): string | null {
  if (prefs?.home !== 'last_section') return null;
  const last = prefs.last_section;
  if (!last) return null;
  return isAllowed(last) ? last : null;
}

/**
 * The match counts of the search (C2-2) per group, shown on collapsed groups so folding never hides search
 * results. Until C2-2 wires the real counts, the slot stays empty and no badge is shown.
 */
export type SettingsSearchMatchCounts = Record<string, number>;
