import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { NavLink, Navigate, Outlet, Route, Routes, useLocation } from 'react-router-dom';
import { markSectionRead, resolveSettingsHome, sanitizeSettingsSidebar, toggleCollapsed, useSaveSettingsSidebar, useSettingsSidebar } from '@/api/settingsSidebar';
import type { SettingsSidebarPrefs, SettingsSearchMatchCounts } from '@/api/settingsSidebar';
import { CollapsibleGroupCard, MobileNavDrawer, ReadMark } from './SettingsSidebar';
import { Calendar } from './Calendar';
import { DocumentLibrary } from './DocumentLibrary';
import { FormTemplates } from './FormTemplates';
import { WebPushSettings } from './WebPushSettings';
import { WikiPagesSettings } from './WikiPagesSettings';
import { ArchiveSettings } from './ArchiveSettings';
import { DocumentSearchIndex } from './DocumentSearchIndex';
import { Notifications } from './Notifications';
import { CommentThreadsSettings } from './CommentThreadsSettings';
import { Retention } from './Retention';
import { Dlp, Freeze, Idle } from './Rules';
import { SlaRules } from './SlaRules';
import { ScopeFlags } from './ScopeFlags';
import { IssueTaskMap } from './IssueTaskMap';
import { WeightSets } from './WeightSets';
import { StaffVisibility } from './StaffVisibility';
import { TeamScopeMatch } from './TeamScopeMatch';
import { DeriveRulesScreen } from './DeriveRules';
import { ReadyNotifyRulesScreen } from './ReadyNotifyRules';
import { GecolOrderWarnings } from './GecolOrderWarnings';
import { MailKinds } from './MailKinds';
import { MailPolicy } from './MailPolicy';
import { MarketplaceApprovals } from './MarketplaceApprovals';
import { MailAccountSettings, MailModuleSettings, MailSharedSettings } from './MailSettings';
import { OutboundSettings } from './OutboundSettings';
import { InboundSettings } from './InboundSettings';
import { AccessRequestTexts } from '@/components/AccessRequestTexts';
import { useMe } from '@/api/hooks';
import { useSecurityPagesAccess } from '@/api/settings';
import { useMyProfile, useUpdateMyProfile } from '@/api/profile';
import { useToast } from '@/components/Toast';
import { NewBadge } from '@/components/NewBadge';
import { ContractorRules } from './ContractorRules';
import { CompanyDocumentTypes } from './CompanyDocumentTypes';
import { PartyTypeMap } from './PartyTypeMap';
import { CompanyOnboardingItems } from './CompanyOnboardingItems';
import { ContractorPerfThresholds } from './ContractorPerfThresholds';
import { CompanyScoreSettings } from './CompanyScoreSettings';
import { RecycleBinScreen } from './RecycleBin';
import { ExportSchedulesScreen } from './ExportSchedules';
import { MatrixCoverageScreen } from './MatrixCoverage';
import { MatrixSimulateScreen } from './MatrixSimulate';
import { ApprovalLevelsScreen } from './ApprovalLevels';
import { AdvancedOpsScreen } from './AdvancedOps';
import { GecolHlcCounts } from './GecolHlcCounts';
import { Lists } from './Lists';
import { RegisterColumns } from './RegisterColumns';
import { CustomRegisters } from './CustomRegisters';
import { IntakeForms } from './IntakeForms';
import { HistoricalWaiver } from './HistoricalWaiver';
import { SequenceSettings } from './SequenceSettings';
import { DataReset } from './DataReset';
import { SystemHealth } from './SystemHealth';
import { TrainingModeSettings } from './TrainingMode';
import { AccessExplanationSettings } from './AccessExplanation';
import { AccessReviewSettings } from './AccessReview';
import { ViewLogSettingsPage } from './ViewLog';
import { ConfigChanges } from './ConfigChanges';
import { StructureByTemplate } from './StructureByTemplate';
import { Imports, TemplateNoticeCard } from './Imports';
import { DuplicateRowsCard } from './DuplicateRows';
import { HeaderAliases } from './HeaderAliases';
import { SiteMerge } from './SiteMerge';
import { KanbanWip } from './KanbanWip';
import { NumberSequences } from './NumberSequences';
import { Studio } from './studio/Studio';
import { SiteMasterColumns } from './SiteMasterColumns';
import { DashboardSettings } from './DashboardSettings';
import { GoalsSettings } from './GoalsSettings';
import { Identity } from './Identity';
import { SecurityLocks } from './SecurityLocks';
import { SecurityPages } from './SecurityPages';
import { EmailInSettingsPage } from './EmailIn';
import { WarehouseLots } from './WarehouseLots';
import { FileLimitsSettings } from './FileLimitsSettings';
import { ScopedSettings } from './ScopedSettings';
import { MeetingCarrySettings } from './MeetingCarrySettings';
import { SystemValues } from './SystemValues';
import { OpsLimits } from './OpsLimits';
import { SchedulesSettings } from './SchedulesSettings';
import { SupportAccess } from './SupportAccess';
import { GuestAccess } from './GuestAccess';
import { NewDeviceCode } from './NewDeviceCode';
import { SigninBlockSettings } from './SigninBlock';
import { ApiTokens } from './ApiTokens';
import { Passkeys } from './Passkeys';
import { DisplaySettings } from './DisplaySettings';
import { PmSchedulesSettings } from './PmSchedulesSettings';
import { DailyPlanSettings } from './DailyPlanSettings';
import { MotionSettings } from './MotionSettings';
import { AlertRules } from './AlertRules';
import { WarrantyDefaultMonths } from './WarrantyDefaultMonths';
import { DraftRegion } from '@/components/DraftRegion';
import { WeatherSettings } from './WeatherSettings';
import { LinkTriggers } from './LinkTriggers';
import { AutomationCentre } from './AutomationCentre';
import { AlertSettingsPanel } from './AlertSettings';
import { PEOPLE_TABS, peopleTabAllowed } from '@/components/PeopleAdmin';
import { TemplateMappingPanel } from '../TemplateMapping';
import { LoginPageSettings } from './LoginPage';
import { CapacitySettings } from './CapacitySettings';
import { MediaSettingsScreen } from './MediaSettings';
import { MediaGeoSettingsCard } from './MediaGeoSettings';
import { PhotoProofSettingsCard } from './PhotoProofSettings';
import { PhotoRulesSettingsCard } from './PhotoRulesSettings';
import { DataQualityScreen } from './DataQuality';
import { DataHubSettings } from './DataHubSettings';
import { FieldPwaSettings } from './FieldPwaSettings';
import { TimeTrackingSettings } from './TimeTrackingSettings';
import { FieldFormsSettings } from './FieldFormsSettings';
import { MapSettings } from './MapSettings';
import { FinanceBudgets } from './FinanceBudgets';
import { StartChecklist } from './StartChecklist';
import { FinanceHubSettings } from './FinanceHubSettings';
import { InterfaceSettings } from './InterfaceSettings';
import { ExpiryRadar } from './ExpiryRadar';
import { AlertsOverview } from './AlertsOverview';
import { DashNumberFormatSettings } from './DashNumberFormatSettings';
import { DashEmptyStateSettings } from './DashEmptyStateSettings';
import { DashDefaultFilterSettings } from './DashDefaultFilterSettings';
import { DashCompareAllSettings } from './DashCompareAllSettings';
import { DashKeyboardSettings } from './DashKeyboardSettings';
import { DashPrintSettings } from './DashPrintSettings';
import { AcceptanceSettings } from './AcceptanceSettings';
import { DashboardScreenSettings } from './DashboardScreenSettings';
import { RowQuickSettings } from './RowQuickSettings';
import { OpenRecordSettings } from './OpenRecordSettings';
import { ChangePreviewSwitch } from '@/components/ChangePreview';
import { BiFeed } from './BiFeed';
import { SettingsSearch, WhereUsed } from './SettingsSearch';
import { SettingsBundle } from './SettingsBundle';

export interface SettingsSection { key: string; adminOnly?: boolean }
/** `advanced`: a rarely used tab; Basic mode (the personal settings_mode) hides it behind "Show advanced". The URL and the rights are unchanged, and the search still finds it. */
export interface SettingsTab { key: string; sections: SettingsSection[]; advanced?: boolean }

/** The tabs of Administration > Settings (F19, and the dashboard tab of F20). Tabs with sections show a sub-navigation inside the tab. */
export const SETTINGS_TABS: readonly SettingsTab[] = [
  // Settings merge (owner approved 2026-11-25): Calendar + SLA rules + Weights all feed the SLA clock
  { key: 'sla', sections: [{ key: 'rules' }, { key: 'calendar' }, { key: 'weights' }, { key: 'scope-flags' }] },
  { key: 'workflow', sections: [{ key: 'editor' }, { key: 'columns' }, { key: 'sequence' }, { key: 'freeze' }, { key: 'idle' }, { key: 'board' }, { key: 'coverage', adminOnly: true }, { key: 'simulate', adminOnly: true }, { key: 'levels', adminOnly: true }, { key: 'advanced-ops', adminOnly: true }] },
  // Lists (the dropdown catalogues, old ddl tab) now sit next to the register columns that use them
  { key: 'registers', sections: [{ key: 'columns' }, { key: 'custom' }, { key: 'intake' }, { key: 'lists' }, { key: 'warehouse-lots' }, { key: 'contractors' }, { key: 'gecol' }, { key: 'derive' }, { key: 'ready' }, { key: 'team-scope' }, { key: 'issue-map' }, { key: 'acceptance' }, { key: 'recycle', adminOnly: true }] },
  // W5: the Document Library section is now named Document types (the old documents/library route redirects); Form templates and Archive are new
  { key: 'documents', sections: [{ key: 'types' }, { key: 'forms' }, { key: 'archive' }, { key: 'media' }, { key: 'pages' }, { key: 'numbering' }, { key: 'search', adminOnly: true }] },
  { key: 'data', advanced: true, sections: [{ key: 'start', adminOnly: true }, { key: 'imports' }, { key: 'mapping' }, { key: 'historical' }, { key: 'counts', adminOnly: true }, { key: 'export' }, { key: 'bundle', adminOnly: true }, { key: 'bi', adminOnly: true }, { key: 'structure', adminOnly: true }, { key: 'quality' }, { key: 'reset', adminOnly: true }, { key: 'health', adminOnly: true }, { key: 'changes', adminOnly: true }, { key: 'training', adminOnly: true }, { key: 'file-limits', adminOnly: true }, { key: 'scoped', adminOnly: true }, { key: 'schedules', adminOnly: true }, { key: 'values', adminOnly: true }] },
  // M5 (2200): the Mail section: the module switch and the shared inboxes are System Admin; the mailbox is personal
  { key: 'mail', sections: [{ key: 'mailbox' }, { key: 'module', adminOnly: true }, { key: 'shared', adminOnly: true }] },
  // Notification policy + Mail kinds (admin only): both are what is sent to people
  { key: 'alerts', sections: [{ key: 'overview' }, { key: 'policy' }, { key: 'expiry', adminOnly: true }, { key: 'threads' }, { key: 'mail', adminOnly: true }, { key: 'automation', adminOnly: true }, { key: 'outbound', adminOnly: true }, { key: 'inbound', adminOnly: true }, { key: 'access-requests', adminOnly: true }, { key: 'rules', adminOnly: true }, { key: 'triggers', adminOnly: true }, { key: 'push', adminOnly: true }] },
  // DLP months is a data-protection rule, so it moved here from SLA
  // N-050: the whole tab is hidden from view-only roles (useSecurityVisible); 'pages' is where a System Admin allows a role
  { key: 'security', advanced: true, sections: [{ key: 'staff' }, { key: 'retention' }, { key: 'dlp' }, { key: 'locks' }, { key: 'limits' }, { key: 'alerts' }, { key: 'support' }, { key: 'guests' }, { key: 'newdevice' }, { key: 'passkeys' }, { key: 'pages' }, { key: 'tokens' }, { key: 'explain' }, { key: 'review', adminOnly: true }, { key: 'viewlog', adminOnly: true }, { key: 'emailin', adminOnly: true }, { key: 'signinblock', adminOnly: true }] },
  // Screens: what users see by default (Dashboard, Display menu of the tables, My Work Daily Plan). Records (V5) is personal: each user sets their own
  { key: 'screens', sections: [{ key: 'dashboard' }, { key: 'tables' }, { key: 'records' }, { key: 'daily-plan' }, { key: 'goals' }, { key: 'pm-schedules' }, { key: 'motion' }, { key: 'login' }, { key: 'capacity' }, { key: 'interface' }, { key: 'time-tracking' }, { key: 'data-hub' }, { key: 'finance-hub' }, { key: 'field-mode' }, { key: 'field-forms' }, { key: 'map' }, { key: 'weather' }, { key: 'marketplace-approvals', adminOnly: true }] },
  // People and access: Users, Assignments, Roles, Permission profiles, Groups, Delegation and the Responsibility Matrix stay their own screens; Settings lists them so there is one place to start
  { key: 'access', sections: [] },
  { key: 'identity', advanced: true, sections: [] },
];

/**
 * Old tab routes (before F19) and the new tab and section each one now opens. Old keys that are also new tab keys
 * (calendar, sla, weights, documents, workflow) reach their default section through the tab's index redirect.
 */
export const LEGACY_SETTINGS_PATHS: Readonly<Record<string, string>> = {
  freeze: 'workflow/freeze',
  idle: 'workflow/idle',
  dlp: 'security/dlp',
  notifications: 'alerts/policy',
  retention: 'security/retention',
  'staff-visibility': 'security/staff',
  'team-scope': 'registers/team-scope',
  lists: 'registers/lists',
  ddl: 'registers/lists',
  calendar: 'sla/calendar',
  weights: 'sla/weights',
  // A-03: the old dashboard link /settings/weight-sets names the weight sets, not the `weights` key; keep it working.
  'weight-sets': 'sla/weights',
  'scope-flags': 'sla/scope-flags',
  dashboard: 'screens/dashboard',
  display: 'screens/tables',
  'my-work': 'screens/daily-plan',
  'my-work/daily-plan': 'screens/daily-plan',
  'sla/dlp': 'security/dlp',
  'contractor-rules': 'registers/contractors',
  'gecol-order': 'registers/gecol',
  'register-columns': 'registers/columns',
  'mail-kinds': 'alerts/mail',
  'documents/mail': 'alerts/mail',
  imports: 'data/imports',
  'historical-waiver': 'data/historical',
  // W3 (2026-11-24): the SiteMaster tab is gone; its Master column menus live in Settings > Workflow > Columns, with the same rights.
  site360: 'workflow/columns',
  'site360-columns': 'workflow/columns',
};

/** N-050: may the signed-in user open the security settings pages? Undefined (still loading) reads as visible, so the nav does not jump for admins; the API blocks either way. */
export function useSecurityVisible(): boolean {
  const acc = useSecurityPagesAccess();
  return acc.data?.may_view !== false;
}

/** N-050: a security settings page for a role that may not see it. The API answers 403 the same way; this is the UI half of the same rule. */
export function RequireSecurity({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const visible = useSecurityVisible();
  if (!visible) return <p className="card p-4 text-mute" data-testid="security-blocked">{t('settings.security_blocked')}</p>;
  return <>{children}</>;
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

function Layout() {
  const { t } = useTranslation();
  const secVisible = useSecurityVisible();
  const { mode, set, busy } = useSettingsMode();
  const prefs = useSettingsSidebar();
  const save = useSaveSettingsSidebar();
  const [mobileOpen, setMobileOpen] = useState(false);
  const tabs = (mode === 'basic' ? SETTINGS_TABS.filter((x) => !x.advanced) : SETTINGS_TABS).filter((tab) => tab.key !== 'security' || secVisible);
  // C2-9: the sidebar state follows the user across devices; the mobile nav starts as a drawer (default).
  const sidebar = sanitizeSettingsSidebar(prefs.data?.settings_sidebar);
  const mobileCollapsed = sidebar.mobile_collapsed !== false;
  const homeOn = sidebar.home === 'last_section';
  const savePrefs = (next: SettingsSidebarPrefs) => {
    if (!prefs.data || save.isPending) return;
    save.mutate({ version: prefs.data.version, settings_sidebar: next });
  };
  const tabLinks = (<>
    <NavLink to="/admin/settings/all" data-testid="settings-tab-all" className={({ isActive }) => `btn ${isActive ? 'btn-accent' : ''}`}>{t('settings.tab_all')}</NavLink>
    {tabs.map((tab) => <NavLink key={tab.key} to={`/admin/settings/${tab.key}`} data-testid={`settings-tab-${tab.key}`} className={({ isActive }) => `btn ${isActive ? 'btn-accent' : ''}`}>{t(`settings.tab_${tab.key}`)}</NavLink>)}
  </>);
  return (
    <div data-testid="page-settings">
      <h1 className="text-2xl font-bold">{t('nav.admin.settings')}</h1>
      <ChangePreviewSwitch />
      <SettingsSearch />
      {mobileCollapsed && (
        <button type="button" className="btn my-3 px-2 py-1 text-xs md:hidden" data-testid="settings-mobile-menu" aria-expanded={mobileOpen} onClick={() => setMobileOpen((v) => !v)}>
          {t('settingsSidebar.mobile_menu')}
        </button>
      )}
      <nav className={`my-3 flex flex-wrap items-center gap-1 ${mobileCollapsed ? 'hidden md:flex' : ''}`} aria-label={t('nav.admin.settings')}>
        {tabLinks}
        <button type="button" className="btn ms-auto px-2 py-1 text-xs" data-testid="settings-mode-toggle" data-mode={mode} disabled={busy} aria-pressed={mode === 'advanced'} onClick={() => set(mode === 'basic' ? 'advanced' : 'basic')}>
          {t(mode === 'basic' ? 'settings.mode_show_advanced' : 'settings.mode_hide_advanced')}
        </button>
        <button type="button" className="btn px-2 py-1 text-xs" data-testid="settings-home-toggle" disabled={!prefs.data || save.isPending} aria-pressed={homeOn} onClick={() => savePrefs({ ...sidebar, home: homeOn ? 'default' : 'last_section' })}>
          {t('settingsSidebar.home_last_section')}
        </button>
      </nav>
      <MobileNavDrawer open={mobileOpen && mobileCollapsed} onClose={() => setMobileOpen(false)} title={t('nav.admin.settings')}>{tabLinks}</MobileNavDrawer>
      <Outlet />
    </div>
  );
}

/** A tab with sections: a small sub-navigation, then the section. System-admin-only sections are hidden from others. */
function TabFrame({ tab }: { tab: string }) {
  const { t } = useTranslation();
  const me = useMe(true);
  const secVisible = useSecurityVisible();
  const def = SETTINGS_TABS.find((x) => x.key === tab);
  const sections = (def?.sections ?? []).filter((s) => !s.adminOnly || me.data?.is_system_admin);
  const section = useLocation().pathname.split('/')[4] ?? '';
  // C2-9: reading-position tracking — the section just opened is marked read and remembered as the last section
  // (best effort: a failed save never blocks the page, and an unchanged value is never sent again).
  const prefs = useSettingsSidebar();
  const save = useSaveSettingsSidebar();
  const savedRef = useRef('');
  const id = section ? `${tab}/${section}` : '';
  useEffect(() => {
    if (!id || !prefs.data || save.isPending) return;
    const cur = sanitizeSettingsSidebar(prefs.data.settings_sidebar);
    const next: SettingsSidebarPrefs = { ...cur, read: markSectionRead(cur.read, id), last_section: id };
    const json = JSON.stringify(next);
    if (json === JSON.stringify(cur) || json === savedRef.current) return;
    savedRef.current = json;
    save.mutate({ version: prefs.data.version, settings_sidebar: next });
  }, [id, prefs.data, save]);
  const read = sanitizeSettingsSidebar(prefs.data?.settings_sidebar).read ?? [];
  if (tab === 'security' && !secVisible) return <p className="card p-4 text-mute" data-testid="security-blocked">{t('settings.security_blocked')}</p>;
  return (
    <div>
      <nav className="mb-3 flex flex-wrap gap-1 border-b border-line pb-2" aria-label={t(`settings.tab_${tab}`)}>
        {sections.map((s) => {
          const sid = `${tab}/${s.key}`;
          return (
            <NavLink key={s.key} to={`/admin/settings/${tab}/${s.key}`} data-testid={`settings-section-${tab}-${s.key}`} className={({ isActive }) => `btn ${isActive ? 'btn-accent' : ''}`}>
              {t(`settings.section_${tab}_${s.key}`)}{read.includes(sid) && <ReadMark label={t('settingsSidebar.read')} />}{tab === 'screens' && s.key === 'interface' && <NewBadge feature="interface-settings" />}
            </NavLink>
          );
        })}
      </nav>
      <WhereUsed id={`${tab}/${section}`} />
      {/* R3-6: a draft of what is typed on a Settings page, except the security tab (nothing of it is kept in the browser) */}
      {tab === 'security' ? <Outlet /> : <DraftRegion id={`settings.${tab}.${section}`} scope="settings"><Outlet /></DraftRegion>}
    </div>
  );
}

/** Keeps the search and hash of an old URL, so `register-columns?register=gecol` still opens that register. */
function LegacyRedirect({ to }: { to: string }) {
  const { search, hash } = useLocation();
  return <Navigate to={{ pathname: `/admin/settings/${to}`, search, hash }} replace />;
}

/** The first page of Settings (review item 11): every tab with its sections, so nobody has to guess where a setting lives. System-admin-only sections are hidden from others. */
function SettingsIndex({ matchCounts }: { matchCounts?: SettingsSearchMatchCounts }) {
  const { t } = useTranslation();
  const me = useMe(true);
  const secVisible = useSecurityVisible();
  const { mode } = useSettingsMode();
  // C2-9: each group folds; the search match counts (C2-2) ride on the folded groups so folding never hides results.
  const prefs = useSettingsSidebar();
  const save = useSaveSettingsSidebar();
  const sidebar = sanitizeSettingsSidebar(prefs.data?.settings_sidebar);
  const collapsed = sidebar.collapsed ?? [];
  const read = sidebar.read ?? [];
  return (
    <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3" data-testid="settings-index">
      {(mode === 'basic' ? SETTINGS_TABS.filter((x) => !x.advanced) : SETTINGS_TABS).filter((tab) => tab.key !== 'security' || secVisible).map((tab) => {
        const sections = tab.sections.filter((s) => !s.adminOnly || me.data?.is_system_admin);
        const isCollapsed = collapsed.includes(tab.key);
        return (
          <CollapsibleGroupCard
            key={tab.key}
            id={tab.key}
            testIdPrefix="settings-index"
            title={t(`settings.tab_${tab.key}`)}
            description={t(`settings.index_${tab.key}`)}
            matchCount={matchCounts?.[tab.key]}
            collapsed={isCollapsed}
            onToggle={() => {
              if (!prefs.data || save.isPending) return;
              save.mutate({ version: prefs.data.version, settings_sidebar: { ...sidebar, collapsed: toggleCollapsed(collapsed, tab.key) } });
            }}
          >
            <h2 className="font-bold"><NavLink to={`/admin/settings/${tab.key}`} className="hover:underline">{t(`settings.tab_${tab.key}`)}</NavLink></h2>
            {sections.length > 0 && (
              <ul className="flex flex-wrap gap-1">
                {sections.map((s) => {
                  const sid = `${tab.key}/${s.key}`;
                  return (
                    <li key={s.key}>
                      <NavLink to={`/admin/settings/${tab.key}/${s.key}`} data-testid={`settings-index-${tab.key}-${s.key}`} className="btn px-2 py-1 text-xs">
                        {t(`settings.section_${tab.key}_${s.key}`)}{read.includes(sid) && <ReadMark label={t('settingsSidebar.read')} />}
                      </NavLink>
                    </li>
                  );
                })}
              </ul>
            )}
          </CollapsibleGroupCard>
        );
      })}
    </section>
  );
}

/** The Settings home: the last visited section when the user chose it, else the first tab. A hidden last section falls back to the default home. */
function SettingsHomeRedirect() {
  const me = useMe(true);
  const secVisible = useSecurityVisible();
  const prefs = useSettingsSidebar();
  const target = resolveSettingsHome(sanitizeSettingsSidebar(prefs.data?.settings_sidebar), (id) => {
    const [tab, section] = id.split('/');
    const def = SETTINGS_TABS.find((x) => x.key === tab);
    const s = def?.sections.find((x) => x.key === section);
    if (!def || !s) return false;
    if (s.adminOnly && !me.data?.is_system_admin) return false;
    if (tab === 'security' && !secVisible) return false;
    return true;
  });
  return <Navigate to={target ?? 'sla'} replace />;
}

/** Settings > Access: the People screens (Users, Roles, ...) listed with what each one holds. Each opens only for people who may open it. */
function AccessHub() {
  const { t } = useTranslation();
  const me = useMe(true);
  return (
    <>
      <WhereUsed id="access" />
    <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3" data-testid="settings-access">
      {PEOPLE_TABS.filter((p) => !p.grant).map((p) => {
        const ok = peopleTabAllowed(me.data, p);
        const n = p.key.slice(6);
        return (
          <div key={p.key} className="card space-y-2 p-4" data-testid={`settings-access-${n}`}>
            <h2 className="font-bold">{t(p.key === 'admin.roles' ? 'nav.admin.roles' : p.label)}</h2>
            <p className="text-xs text-mute">{t(`settings.access_${n}`)}</p>
            {ok ? <NavLink to={p.to} data-testid={`settings-access-open-${n}`} className="btn px-2 py-1 text-xs">{t('settings.access_open')}</NavLink> : <p className="text-xs text-mute">{t('settings.access_no')}</p>}
          </div>
        );
      })}
    </section>
    </>
  );
}

/** Mounted at `admin/settings/*`. */
export function SettingsRoutes() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<SettingsHomeRedirect />} />
        <Route path="all" element={<SettingsIndex />} />
        <Route path="access" element={<AccessHub />} />
        <Route path="identity" element={<><WhereUsed id="identity" /><Identity /></>} />
        <Route path="screens" element={<TabFrame tab="screens" />}>
          <Route index element={<Navigate to="dashboard" replace />} />
          <Route path="dashboard" element={<><DashboardScreenSettings /><DashboardSettings /><DashNumberFormatSettings /><DashEmptyStateSettings /><DashDefaultFilterSettings /><DashCompareAllSettings /><DashKeyboardSettings /><DashPrintSettings /></>} />
          <Route path="tables" element={<DisplaySettings />} />
          <Route path="records" element={<OpenRecordSettings />} />
          <Route path="daily-plan" element={<DailyPlanSettings />} />
          <Route path="goals" element={<GoalsSettings />} />
          <Route path="pm-schedules" element={<PmSchedulesSettings />} />
          <Route path="motion" element={<MotionSettings />} />
          <Route path="login" element={<LoginPageSettings />} />
          <Route path="capacity" element={<CapacitySettings />} />
          <Route path="interface" element={<><InterfaceSettings /><RowQuickSettings /></>} />
          <Route path="data-hub" element={<DataHubSettings />} />
          <Route path="field-mode" element={<FieldPwaSettings />} />
          <Route path="time-tracking" element={<TimeTrackingSettings />} />
          <Route path="field-forms" element={<FieldFormsSettings />} />
          <Route path="map" element={<MapSettings />} />
          <Route path="weather" element={<WeatherSettings />} />
          <Route path="marketplace-approvals" element={<MarketplaceApprovals />} />
          <Route path="finance-hub" element={<><FinanceHubSettings /><FinanceBudgets /></>} />
        </Route>
        <Route path="mail" element={<TabFrame tab="mail" />}>
          <Route index element={<Navigate to="mailbox" replace />} />
          <Route path="mailbox" element={<MailAccountSettings />} />
          <Route path="module" element={<MailModuleSettings />} />
          <Route path="shared" element={<MailSharedSettings />} />
        </Route>
        <Route path="alerts" element={<TabFrame tab="alerts" />}>
          <Route index element={<Navigate to="policy" replace />} />
          <Route path="overview" element={<AlertsOverview sections={(SETTINGS_TABS.find((x) => x.key === 'alerts')?.sections ?? []).map((x) => x.key)} />} />
          <Route path="policy" element={<Notifications />} />
          <Route path="threads" element={<CommentThreadsSettings />} />
          <Route path="mail" element={<><MailPolicy /><MailKinds /></>} />
          <Route path="expiry" element={<ExpiryRadar />} />
          <Route path="automation" element={<AutomationCentre />} />
          <Route path="outbound" element={<OutboundSettings />} />
          <Route path="inbound" element={<InboundSettings />} />
          <Route path="access-requests" element={<AccessRequestTexts />} />
          <Route path="rules" element={<AlertRules />} />
          <Route path="triggers" element={<LinkTriggers />} />
          <Route path="push" element={<WebPushSettings />} />
        </Route>
        <Route path="workflow" element={<TabFrame tab="workflow" />}>
          <Route index element={<Navigate to="editor" replace />} />
          <Route path="editor" element={<Studio />} />
          <Route path="columns" element={<SiteMasterColumns />} />
          <Route path="sequence" element={<SequenceSettings />} />
          <Route path="freeze" element={<Freeze />} />
          <Route path="idle" element={<Idle />} />
          <Route path="board" element={<KanbanWip />} />
          <Route path="coverage" element={<MatrixCoverageScreen />} />
          <Route path="simulate" element={<MatrixSimulateScreen />} />
          <Route path="levels" element={<ApprovalLevelsScreen />} />
          <Route path="advanced-ops" element={<AdvancedOpsScreen />} />
        </Route>
        <Route path="sla" element={<TabFrame tab="sla" />}>
          <Route index element={<Navigate to="rules" replace />} />
          <Route path="rules" element={<SlaRules />} />
          <Route path="calendar" element={<Calendar />} />
          <Route path="weights" element={<WeightSets />} />
          <Route path="scope-flags" element={<ScopeFlags />} />
        </Route>
        <Route path="registers" element={<TabFrame tab="registers" />}>
          <Route index element={<Navigate to="columns" replace />} />
          <Route path="columns" element={<RegisterColumns />} />
          <Route path="custom" element={<CustomRegisters />} />
          <Route path="intake" element={<IntakeForms />} />
          <Route path="lists" element={<Lists />} />
          <Route path="warehouse-lots" element={<WarehouseLots />} />
          <Route path="recycle" element={<RecycleBinScreen />} />
          <Route path="contractors" element={<><ContractorRules /><PartyTypeMap /><CompanyDocumentTypes /><CompanyOnboardingItems /><ContractorPerfThresholds /><CompanyScoreSettings /><WarrantyDefaultMonths /></>} />
          <Route path="gecol" element={<GecolOrderWarnings />} />
          <Route path="derive" element={<DeriveRulesScreen />} />
          <Route path="ready" element={<ReadyNotifyRulesScreen />} />
          <Route path="team-scope" element={<TeamScopeMatch />} />
          <Route path="acceptance" element={<AcceptanceSettings />} />
          <Route path="issue-map" element={<IssueTaskMap />} />
          <Route path="meeting-carry" element={<MeetingCarrySettings />} />
        </Route>
        <Route path="documents" element={<TabFrame tab="documents" />}>
          <Route index element={<Navigate to="types" replace />} />
          <Route path="types" element={<DocumentLibrary />} />
          <Route path="library" element={<LegacyRedirect to="documents/types" />} />
          <Route path="forms" element={<FormTemplates />} />
          <Route path="archive" element={<ArchiveSettings />} />
          <Route path="media" element={<><MediaSettingsScreen /><MediaGeoSettingsCard /><PhotoProofSettingsCard /><PhotoRulesSettingsCard /></>} />
          <Route path="pages" element={<WikiPagesSettings />} />
          <Route path="numbering" element={<NumberSequences />} />
          <Route path="search" element={<DocumentSearchIndex />} />
          </Route>
        <Route path="data" element={<TabFrame tab="data" />}>
          <Route index element={<Navigate to="imports" replace />} />
          <Route path="imports" element={<><Imports /><TemplateNoticeCard /><DuplicateRowsCard /><SiteMerge /><HeaderAliases /></>} />
          <Route path="mapping" element={<TemplateMappingPanel />} />
          <Route path="historical" element={<HistoricalWaiver />} />
          <Route path="counts" element={<GecolHlcCounts />} />
          <Route path="export" element={<ExportSchedulesScreen />} />
          <Route path="bi" element={<BiFeed />} />
          <Route path="bundle" element={<SettingsBundle />} />
          <Route path="structure" element={<StructureByTemplate />} />
          <Route path="start" element={<StartChecklist />} />
          <Route path="quality" element={<DataQualityScreen />} />
          <Route path="reset" element={<DataReset />} />
          <Route path="health" element={<SystemHealth />} />
          <Route path="training" element={<TrainingModeSettings />} />
          <Route path="schedules" element={<SchedulesSettings />} />
          <Route path="file-limits" element={<FileLimitsSettings />} />
          <Route path="scoped" element={<ScopedSettings />} />
          <Route path="values" element={<SystemValues />} />
          <Route path="changes" element={<ConfigChanges />} />
        </Route>
        <Route path="security" element={<TabFrame tab="security" />}>
          <Route index element={<Navigate to="staff" replace />} />
          <Route path="staff" element={<RequireSecurity><StaffVisibility /></RequireSecurity>} />
          <Route path="retention" element={<RequireSecurity><Retention /></RequireSecurity>} />
          <Route path="dlp" element={<RequireSecurity><Dlp /></RequireSecurity>} />
          <Route path="locks" element={<RequireSecurity><SecurityLocks /></RequireSecurity>} />
          <Route path="limits" element={<RequireSecurity><OpsLimits /></RequireSecurity>} />
          <Route path="alerts" element={<RequireSecurity><AlertSettingsPanel /></RequireSecurity>} />
          <Route path="support" element={<RequireSecurity><SupportAccess /></RequireSecurity>} />
          <Route path="newdevice" element={<RequireSecurity><NewDeviceCode /></RequireSecurity>} />
          <Route path="passkeys" element={<RequireSecurity><Passkeys /></RequireSecurity>} />
          <Route path="pages" element={<RequireSecurity><SecurityPages /></RequireSecurity>} />
          <Route path="staff" element={<StaffVisibility />} />
          <Route path="retention" element={<Retention />} />
          <Route path="dlp" element={<Dlp />} />
          <Route path="locks" element={<SecurityLocks />} />
          <Route path="limits" element={<OpsLimits />} />
          <Route path="alerts" element={<AlertSettingsPanel />} />
          <Route path="support" element={<SupportAccess />} />
          <Route path="guests" element={<GuestAccess />} />
          <Route path="newdevice" element={<NewDeviceCode />} />
          <Route path="passkeys" element={<Passkeys />} />
          <Route path="signinblock" element={<SigninBlockSettings />} />
          <Route path="explain" element={<AccessExplanationSettings />} />
          <Route path="review" element={<AccessReviewSettings />} />
          <Route path="viewlog" element={<ViewLogSettingsPage />} />
          <Route path="tokens" element={<ApiTokens />} />
          <Route path="emailin" element={<EmailInSettingsPage />} />
        </Route>
        {Object.entries(LEGACY_SETTINGS_PATHS).map(([old, to]) => <Route key={old} path={old} element={<LegacyRedirect to={to} />} />)}
      </Route>
    </Routes>
  );
}
