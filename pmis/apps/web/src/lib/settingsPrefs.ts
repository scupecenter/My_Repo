import { useMyProfile } from '@/api/profile';

type SettingsDefaultPage = 'start' | 'all' | 'last';

/** The last Settings section the person visited, remembered in this browser for the "last section" default page. */
export const LAST_SETTINGS_SECTION_KEY = 'pmis.settings.lastSection';

export function readLastSettingsSection(): string | null {
  try {
    const v = localStorage.getItem(LAST_SETTINGS_SECTION_KEY);
    return v && /^[a-z-]+\/[a-z0-9-]+$/.test(v) ? v : null;
  } catch { return null; }
}

export function writeLastSettingsSection(section: string): void {
  try { localStorage.setItem(LAST_SETTINGS_SECTION_KEY, section); } catch { /* storage blocked */ }
}

/**
 * The person's Settings preferences (migration 10182): the default page, the goals strip and the "changed by
 * others" block of the start page, the Changed dots, the shipped default beside each setting, and the '/' search
 * shortcut. One reader for every Settings surface, so there is no second default. The goals strip and the "changed
 * by others" block are read by the S2-4 start page when it lands; the default page, the dots, the show-defaults
 * toggle and the shortcut are wired here.
 */
/** Prefix of the dismissed-banner keys in this browser (InfoBanner closeId). */
export const BANNER_PREFIX = 'pmis.banner.closed.';

/** The starred-sections draft key on the server (settingsStars). */
export const STARS_DRAFT_KEY = 'form.viewpref.settings-stars';

export function useSettingsPrefs(): {
  defaultPage: SettingsDefaultPage;
  showGoals: boolean;
  showChangedByOthers: boolean;
  showChangedDots: boolean;
  showDefaults: boolean;
  searchShortcut: boolean;
} {
  const q = useMyProfile();
  const a = (q.data?.appearance ?? {}) as Record<string, string | undefined>;
  const page = a.settings_default_page;
  return {
    defaultPage: page === 'all' || page === 'last' ? page : 'start',
    showGoals: a.settings_show_goals !== 'off',
    showChangedByOthers: a.settings_show_changed_by_others !== 'off',
    showChangedDots: a.settings_show_changed_dots !== 'off',
    showDefaults: a.settings_show_defaults !== 'off',
    searchShortcut: a.settings_search_shortcut !== 'off',
  };
}
