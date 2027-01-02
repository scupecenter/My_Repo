import type { ReactNode } from 'react';
import { NavLink } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useUiFeatures } from '@/api/uiFeatures';
import { SETTINGS_GROUPS, hubOfTab } from './settingsGroups';
import { usePinList } from '@/lib/pins';
import { setPinKey } from '@/lib/pinKeys';
import { changedSections, tabHasChanged } from './settingsDefaults';
import type { SettingsTab } from './settingsTabs';

/**
 * The Settings sidebar (replaces the two rows of tabs): three labelled groups, each tab with the number of sections it holds. Text labels, not icons only,
 * so Arabic readers and new administrators find things. In right-to-left it sits on the right. Tabs the person may not see (Basic mode, rights) are not listed.
 */
export function SettingsSidebar({ tabs, countOf, changedTabs }: { tabs: readonly SettingsTab[]; countOf: (tab: SettingsTab) => number; changedTabs?: ReadonlySet<string> }) {
  const { t } = useTranslation();
  const changed = changedSections(useUiFeatures());
  const sidebarPins = usePinList();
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
                    <span className="flex items-center">
                    <NavLink to={`/admin/settings/${tab.key}`} data-testid={`settings-tab-${tab.key}`} data-hub={hubOfTab(tab.key)?.key ?? ''} className="sui-nav-link flex-1">
                      <span>{t(`settings.tab_${tab.key}`)}{changedTabs?.has(tab.key) && <span aria-label={t('settings.changed')} title={t('settings.changed')} data-testid={`settings-tab-changed-${tab.key}`} className="ms-1 inline-block h-2 w-2 rounded-full bg-accent" />}{tabHasChanged(changed, tab.key) && <span data-testid={`settings-dot-${tab.key}`} title={t('settings.has_changed')} className="ms-1.5 inline-block h-2 w-2 rounded-full bg-wait align-middle"><span className="sr-only">{t('settings.has_changed')}</span></span>}</span>
                      {n > 0 && <span className="rounded-full border border-line bg-card2 px-1.5 text-xs tabular-nums text-mute" data-testid={`settings-count-${tab.key}`}>{n}</span>}
                    </NavLink>
                    {(() => { const k = setPinKey(`/admin/settings/${tab.key}`); const on = sidebarPins.pins.includes(k);
                      return <button type="button" data-testid={`settings-pin-${tab.key}`} aria-pressed={on}
                        aria-label={t(on ? 'settings.unpin_sidebar' : 'settings.pin_sidebar', { defaultValue: on ? 'Unpin from sidebar' : 'Pin to sidebar' })}
                        className="px-1 text-mute" onClick={() => sidebarPins.setPins(on ? sidebarPins.pins.filter((x) => x !== k) : [...sidebarPins.pins, k])}>{on ? '★' : '☆'}</button>; })()}
                    </span>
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


/**
 * C2-9: the collapsible settings group card and the mobile nav drawer. A collapsed group keeps its header and
 * the search match count (C2-2 fills the slot; until then no badge is shown), so folding never hides results.
 */
export function ReadMark({ label }: { label: string }) {
  return (
    <span
      className="inline-block h-2 w-2 rounded-full bg-accent align-middle"
      role="img"
      aria-label={label}
      title={label}
      data-testid="settings-read-mark"
    />
  );
}

export function CollapsibleGroupCard({
  id, title, description, value, matchCount, collapsed, onToggle, children, testIdPrefix = 'settings-group',
}: {
  id: string;
  title: string;
  description: string;
  value?: string | null;
  matchCount?: number;
  collapsed: boolean;
  onToggle: () => void;
  children: ReactNode;
  testIdPrefix?: string;
}) {
  const { t } = useTranslation();
  return (
    <div className="card space-y-2 p-4" data-testid={`${testIdPrefix}-${id}`}>
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={!collapsed}
          aria-controls={`${testIdPrefix}-body-${id}`}
          data-testid={`${testIdPrefix}-toggle-${id}`}
          className="flex min-w-0 flex-1 items-center gap-2 text-start font-bold hover:underline"
        >
          <span aria-hidden="true">{collapsed ? '▸' : '▾'}</span>
          <span className="min-w-0 truncate">{title}</span>
        </button>
        {collapsed && matchCount !== undefined && matchCount > 0 && (
          <span className="rounded-full bg-accent px-2 py-0.5 text-xs font-bold text-on-accent" data-testid={`${testIdPrefix}-matches-${id}`}>
            {t('settingsSidebar.matches', { count: matchCount })}
          </span>
        )}
      </div>
      {collapsed ? (
        value ? <p className="text-xs font-semibold" data-testid={`${testIdPrefix}-${id}-value`}>{value}</p> : null
      ) : (
        <div id={`${testIdPrefix}-body-${id}`}>
          <p className="text-xs text-mute">{description}</p>
          {children}
        </div>
      )}
    </div>
  );
}

/** The settings nav as a drawer on mobile (a button opens it; it closes on navigation). Desktop keeps the row. */
export function MobileNavDrawer({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: string; children: ReactNode }) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-40 md:hidden" data-testid="settings-mobile-drawer">
      <button type="button" aria-label={title} className="absolute inset-0 bg-black/50" onClick={onClose} data-testid="settings-mobile-drawer-backdrop" />
      <div className="absolute inset-y-0 start-0 flex w-72 max-w-[85vw] flex-col gap-1 overflow-y-auto bg-surface p-3 shadow-lg">
        <div className="flex items-center justify-between">
          <h2 className="font-bold">{title}</h2>
          <button type="button" onClick={onClose} aria-label={title} data-testid="settings-mobile-drawer-close" className="btn px-2 py-1 text-xs">✕</button>
        </div>
        <nav aria-label={title} className="flex flex-col gap-1" onClick={onClose}>{children}</nav>
      </div>
    </div>
  );
}
