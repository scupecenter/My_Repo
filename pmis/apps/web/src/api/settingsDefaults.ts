import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from './client';
import { SECTION_KEYS } from '@/lib/settingsDefaults';

/** One row of GET /settings/defaults (migration 10181, contract 0.15.10181). */
export interface SettingDefaultRow {
  key: string;
  shipped: unknown;
  current: unknown;
  changed: boolean;
  source: 'audit' | 'seed' | 'registry';
  group?: string | null;
  section?: string | null;
  screen?: string | null;
  changed_at: string | null;
  changed_by: string | null;
  changes: number;
}

export interface SettingsDefaults {
  items: SettingDefaultRow[];
  limits: {
    retention_note: string;
    never_saved_invisible: string;
    creation_rows_excluded: string;
    scoped_and_personal: string;
  };
}

/** GET /settings/defaults: the shipped value, the current value and whether it changed, per setting key. Admins only; anyone else reads an empty set (no error shown). */
export const useSettingsDefaults = () =>
  useQuery({ queryKey: ['settings-defaults'], retry: false, staleTime: 60_000, queryFn: () => api.get<SettingsDefaults>('/settings/defaults') });

/**
 * The sections (and tabs) with a Changed dot: a setting changed when its shipped value differs from its current value.
 * The section comes from the settings registry declaration carried on the row (the single catalogue); the
 * SECTION_KEYS snapshot is only a fallback for rows read before the registry lands. A key with no section
 * gets no dot, never a wrong one.
 * The sidebar of S2-4 reuses this same hook, so the dots move there without a second implementation.
 */
export function useChangedSections(): { sections: Set<string>; tabs: Set<string> } {
  const q = useSettingsDefaults();
  return useMemo(() => {
    const sections = new Set<string>();
    const tabs = new Set<string>();
    for (const row of q.data?.items ?? []) {
      if (!row.changed) continue;
      const section = row.section ?? SECTION_KEYS[row.key];
      if (!section) continue;
      sections.add(section);
      tabs.add(section.split('/')[0]);
    }
    return { sections, tabs };
  }, [q.data]);
}
