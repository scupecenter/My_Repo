import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from './client';

/** One row of GET /settings/engine/defaults (migration 9640, contract 0.15.9640), generated from the settings registry. */
interface SettingDefaultRow {
  key: string;
  group: string | null;
  section: string | null;
  screen: string | null;
  shipped: unknown;
  current: unknown;
  changed: boolean;
  source: 'audit' | 'seed' | 'registry';
  changed_at: string | null;
  changed_by: string | null;
  changes: number;
}

interface SettingsDefaults {
  items: SettingDefaultRow[];
  limits: {
    retention_note: string;
    never_saved_invisible: string;
    creation_rows_excluded: string;
    scoped_and_personal: string;
  };
}

/** GET /settings/engine/defaults: the shipped value, the current value and whether it changed, per setting key. Admins only; anyone else gets no dots. */
const useSettingsDefaults = () =>
  useQuery({ queryKey: ['settings-defaults'], retry: false, staleTime: 60_000, queryFn: () => api.get<SettingsDefaults>('/settings/engine/defaults') });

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
 * The section comes from the settings registry declaration carried on the row (the single catalogue); a key with no
 * declared section gets no dot, never a wrong one. No key-to-section catalogue is kept in code.
 * The sidebar reuses this same hook, so the dots move there without a second implementation.
 */
export function useChangedSections(): { sections: Set<string>; tabs: Set<string> } {
  const q = useSettingsDefaults();
  return useMemo(() => {
    const sections = new Set<string>();
    const tabs = new Set<string>();
    for (const row of q.data?.items ?? []) {
      if (!row.changed || !row.section) continue;
      sections.add(row.section);
      tabs.add(row.section.split('/')[0]);
    }
    return { sections, tabs };
  }, [q.data]);
}
