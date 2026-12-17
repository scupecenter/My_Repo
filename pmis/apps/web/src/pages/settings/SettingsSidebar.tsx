import { NavLink } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useUiFeatures } from '@/api/uiFeatures';
import { SETTINGS_GROUPS } from './settingsGroups';
import { changedSections, tabHasChanged } from './settingsDefaults';
import type { SettingsTab } from './settingsTabs';
import { AttentionDot } from './SettingsAttention';

/**
 * The Settings sidebar (replaces the two rows of tabs): three labelled groups, each tab with the number of sections it holds. Text labels, not icons only,
 * so Arabic readers and new administrators find things. In right-to-left it sits on the right. Tabs the person may not see (Basic mode, rights) are not listed.
 */
export function SettingsSidebar({ tabs, countOf, changedTabs }: { tabs: readonly SettingsTab[]; countOf: (tab: SettingsTab) => number; changedTabs?: ReadonlySet<string> }) {
  const { t } = useTranslation();
  const changed = changedSections(useUiFeatures());
  return (
    <nav className="space-y-4" aria-label={t('nav.admin.settings')} data-testid="settings-sidebar">
      <ul className="space-y-1">
        <li><NavLink to="/admin/settings" end data-testid="settings-tab-home" className="sui-nav-link font-semibold">{t('settings.home')}</NavLink></li>
        <li><NavLink to="/admin/settings/all" data-testid="settings-tab-all" className="sui-nav-link font-semibold">{t('settings.tab_all')}{changedTabs && changedTabs.size > 0 && <span aria-label={t('settings.changed')} title={t('settings.changed')} data-testid="settings-tab-all-changed" className="ms-1 inline-block h-2 w-2 rounded-full bg-accent" />}</NavLink></li>
      </ul>
      {SETTINGS_GROUPS.map((g) => {
        const items = g.tabs.map((k) => tabs.find((x) => x.key === k)).filter((x): x is SettingsTab => !!x);
        // A group with no tabs yet (PMO: its pages arrive with the PMO packages) still shows its header, linking to its landing page.
        if (items.length === 0) return (
          <section key={g.key} data-testid={`settings-group-${g.key}`} aria-labelledby={`settings-group-h-${g.key}`}>
            <h2 id={`settings-group-h-${g.key}`} className="px-2 pb-1 pt-1 text-xs font-bold uppercase tracking-wide text-mute"><NavLink to={`/admin/settings/group/${g.key}`} data-testid={`settings-group-link-${g.key}`} className="hover:underline">{t(`settings.group_${g.key}`)}</NavLink></h2>
          </section>
        );
        return (
          <section key={g.key} data-testid={`settings-group-${g.key}`} aria-labelledby={`settings-group-h-${g.key}`}>
            <h2 id={`settings-group-h-${g.key}`} className="px-2 pb-1 pt-1 text-xs font-bold uppercase tracking-wide text-mute"><NavLink to={`/admin/settings/group/${g.key}`} data-testid={`settings-group-link-${g.key}`} className="hover:underline">{t(`settings.group_${g.key}`)}</NavLink></h2>
            <ul className="space-y-0.5">
              {items.map((tab) => {
                const n = countOf(tab);
                return (
                  <li key={tab.key}>
                    <NavLink to={`/admin/settings/${tab.key}`} data-testid={`settings-tab-${tab.key}`} className="sui-nav-link">
                      <span>{t(`settings.tab_${tab.key}`)}<AttentionDot tab={tab.key} />{changedTabs?.has(tab.key) && <span aria-label={t('settings.changed')} title={t('settings.changed')} data-testid={`settings-tab-changed-${tab.key}`} className="ms-1 inline-block h-2 w-2 rounded-full bg-accent" />}{tabHasChanged(changed, tab.key) && <span data-testid={`settings-dot-${tab.key}`} title={t('settings.has_changed')} className="ms-1.5 inline-block h-2 w-2 rounded-full bg-wait align-middle"><span className="sr-only">{t('settings.has_changed')}</span></span>}</span>
                      {n > 0 && <span className="rounded-full border border-line bg-card2 px-1.5 text-xs tabular-nums text-mute" data-testid={`settings-count-${tab.key}`}>{n}</span>}
                    </NavLink>
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </nav>
  );
}
