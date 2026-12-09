import { setPinKey } from '@/lib/pinKeys';
import { SETTINGS_TABS } from '@/pages/settings/Settings';

export type SettingsPinTarget = { key: string; path: string; tab: string; section: string | null };

/**
 * Pin item 5: the Settings pages a set.<slug> pin of the profile pin list can name. The key is built from the same path the router serves, so a renamed
 * or removed page simply no longer resolves and drops out of Favourites. Sections hidden from the caller (admin-only) still resolve: the router and the
 * rights already decide who may open the page.
 */
export function settingsPinTargets(): SettingsPinTarget[] {
  const out: SettingsPinTarget[] = [];
  for (const tab of SETTINGS_TABS) {
    if (!tab.sections.length) out.push({ key: setPinKey(`/admin/settings/${tab.key}`), path: `/admin/settings/${tab.key}`, tab: tab.key, section: null });
    for (const s of tab.sections) out.push({ key: setPinKey(`/admin/settings/${tab.key}/${s.key}`), path: `/admin/settings/${tab.key}/${s.key}`, tab: tab.key, section: s.key });
  }
  return out;
}

/** The Settings page of a set.<slug> pin key, or null when the key names none (renamed or removed page, another kind of key). */
export function resolveSettingsPin(key: string): SettingsPinTarget | null {
  if (!key.startsWith('set.')) return null;
  return settingsPinTargets().find((x) => x.key === key) ?? null;
}
