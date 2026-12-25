import { useTranslation } from 'react-i18next';
import { useSecurityPagesAccess } from '@/api/settings';
import { useMyProfile, useUpdateMyProfile } from '@/api/profile';
import { useToast } from '@/components/Toast';
import { SETTINGS_TABS, settingsSectionVisible, type SettingsTab, type SettingsViewer } from './settingsTabs';

/** N-050: may the signed-in user open the security settings pages? Undefined (still loading) reads as visible, so the nav does not jump for admins; the API blocks either way. */
export function useSecurityVisible(): boolean {
  const acc = useSecurityPagesAccess();
  return acc.data?.may_view !== false;
}

/** Basic or Advanced Settings (N-051): a personal choice (ui_prefs.settings_mode). Basic hides the tabs marked `advanced`; the link shows them again. */
export function useSettingsMode() {
  const q = useMyProfile();
  const save = useUpdateMyProfile();
  const toast = useToast();
  const { t } = useTranslation();
  const mode = (q.data?.appearance as { settings_mode?: string } | undefined)?.settings_mode === 'basic' ? 'basic' : 'advanced';
  const set = (m: 'basic' | 'advanced') => {
    if (!q.data) return;
    save.mutate({ version: q.data.version, patch: { ui_prefs: { settings_mode: m } } }, { onError: () => toast(t('settings.mode_locked')) });
  };
  return { mode, set, busy: save.isPending };
}

/** The tabs this person may see right now: Basic mode hides the advanced tabs, and the security tab follows its own right. The sidebar, the start-page hubs and All settings all list exactly these, so no hub ever names a tab the person cannot open. */
export function visibleSettingsTabs(mode: string, securityVisible: boolean): readonly SettingsTab[] {
  return (mode === 'basic' ? SETTINGS_TABS.filter((x) => !x.advanced) : SETTINGS_TABS).filter((tab) => tab.key !== 'security' || securityVisible);
}

/** Pages a tab holds for this person: its visible sections, or the tab itself when it has none (Access, Identity). */
export function settingsTabPages(tab: SettingsTab, viewer: SettingsViewer | boolean | null | undefined): number {
  const sections = tab.sections.filter((s) => settingsSectionVisible(s, viewer)).length;
  return sections > 0 ? sections : 1;
}
