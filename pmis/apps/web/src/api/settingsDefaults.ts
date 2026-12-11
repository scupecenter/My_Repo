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
  source: 'audit' | 'seed';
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
 * Whether a setting was never saved (must-have م-12): the defaults reader lists only settings with an audit row, so
 * a key with no row was never saved and the page shows the shipped default. The reader is admin-only; outside an
 * admin page the answer is "not never-saved" rather than a wrong note.
 */
export function useNeverSaved(key: string): boolean {
  const q = useSettingsDefaults();
  return useMemo(() => {
    if (!q.data) return false;
    return !q.data.items.some((row) => row.key === key);
  }, [q.data, key]);
}

/**
 * The sections (and tabs) with a Changed dot: a setting changed when its shipped value differs from its current value.
 * Only keys mapped in SECTION_KEYS get a dot; unmapped keys (scoped, personal, unverified) never show a wrong dot.
 * The sidebar of S2-4 reuses this same hook, so the dots move there without a second implementation.
 */
export function useChangedSections(): { sections: Set<string>; tabs: Set<string> } {
  const q = useSettingsDefaults();
  return useMemo(() => {
    const sections = new Set<string>();
    const tabs = new Set<string>();
    for (const row of q.data?.items ?? []) {
      if (!row.changed) continue;
      const section = SECTION_KEYS[row.key];
      if (!section) continue;
      sections.add(section);
      tabs.add(section.split('/')[0]);
    }
    return { sections, tabs };
  }, [q.data]);
}
