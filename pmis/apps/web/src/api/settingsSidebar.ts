import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './client';

/**
 * C2-9: the settings sidebar state (collapse, reading position, last section) in users.ui_prefs
 * (PUT /settings/ui-prefs), so it follows the user across devices. No new migration.
 */
export interface SettingsSidebarPrefs {
  collapsed?: string[];
  read?: string[];
  last_section?: string | null;
  home?: 'default' | 'last_section';
  mobile_collapsed?: boolean;
}

export interface SettingsSidebarState { settings_sidebar: SettingsSidebarPrefs; version: number }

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

const SECTION_KEY = /^[a-z0-9_]+\/[a-z0-9_]+$/;
const GROUP_KEY = /^[a-z0-9_]+(\/[a-z0-9_]+)?$/;
const cleanList = (v: unknown, max: number, key: RegExp): string[] | undefined => {
  if (!Array.isArray(v)) return undefined;
  const seen = new Set<string>();
  const out: string[] = [];
  for (const x of v) {
    if (typeof x === 'string' && key.test(x) && !seen.has(x)) { seen.add(x); out.push(x); }
  }
  return out.slice(0, max);
};

/** Keeps only the known keys with allowed values (server data is already checked; this guards older cached copies). */
export function sanitizeSettingsSidebar(raw: unknown): SettingsSidebarPrefs {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const r = raw as Record<string, unknown>;
  const out: SettingsSidebarPrefs = {};
  const collapsed = cleanList(r.collapsed, 50, GROUP_KEY); if (collapsed) out.collapsed = collapsed;
  const read = cleanList(r.read, 500, SECTION_KEY); if (read) out.read = read;
  if (typeof r.last_section === 'string' && SECTION_KEY.test(r.last_section)) out.last_section = r.last_section;
  else if (r.last_section === null) out.last_section = null;
  if (r.home === 'default' || r.home === 'last_section') out.home = r.home;
  if (typeof r.mobile_collapsed === 'boolean') out.mobile_collapsed = r.mobile_collapsed;
  return out;
}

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
