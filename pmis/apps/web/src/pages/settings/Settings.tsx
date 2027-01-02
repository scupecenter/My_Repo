import { Fragment, lazy, Suspense, useEffect, useRef, useState, type ReactNode } from 'react';
import { Star } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { NavLink, Navigate, Outlet, Route, Routes, useLocation } from 'react-router-dom';
import { Calendar } from './Calendar';
import { DocumentLibrary } from './DocumentLibrary';
import { FormTemplates } from './FormTemplates';
import { WebPushSettings } from './WebPushSettings';
import { AiSettings } from './AiSettings';
import { VoiceSettings } from './VoiceSettings';
import { WikiPagesSettings } from './WikiPagesSettings';
import { ArchiveSettings } from './ArchiveSettings';
import { EntityKindsSettings } from './EntityKindsSettings';
import { LinkTypesSettings } from './LinkTypesSettings';
import { FileSourcesSettings } from './FileSourcesSettings';
import { LegalHoldsSettings } from './LegalHoldsSettings';
import { DocumentSearchIndex } from './DocumentSearchIndex';
import { Notifications } from './Notifications';
import { CommentThreadsSettings } from './CommentThreadsSettings';
import { MessagingSettings } from './MessagingSettings';
import { ChannelsSettings } from './ChannelsSettings';
import { ReactionsSettings } from './ReactionsSettings';
import { ConnectSearchSettings } from './ConnectSearchSettings';
import { ConnectPinsSettings } from './ConnectPinsSettings';
import { ConnectAdvancedSettings } from './ConnectAdvancedSettings';
import { ConnectChannelThreadsSettings } from './ConnectChannelThreadsSettings';
import { ConnectPresenceSettings } from './ConnectPresenceSettings';
import { ConnectDraftsSettings } from './ConnectDraftsSettings';
import { ConnectAskSettings } from './ConnectAskSettings';
import { AskSettings } from './AskSettings';
import { ConnectExternalSettings } from './ConnectExternalSettings';
import { ConnectLinkPreviewsSettings } from './ConnectLinkPreviewsSettings';
import { MeetingsSettings } from './MeetingsSettings';
import { AnnouncementAnalytics } from './AnnouncementAnalytics';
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
import { Marketplace } from './Marketplace';
import { MarketplaceApprovals } from './MarketplaceApprovals';
import { MailAccountSettings, MailModuleSettings, MailSharedSettings } from './MailSettings';
import { EmailChannelSettings } from './EmailChannelSettings';
import { OutboundSettings } from './OutboundSettings';
import { InboundSettings } from './InboundSettings';
import { AccessRequestTexts } from '@/components/AccessRequestTexts';
import { useMe } from '@/api/hooks';
import { useChangedSections } from '@/api/settingsDefaults';
import { readLastSettingsSection, useSettingsPrefs, writeLastSettingsSection } from '@/lib/settingsPrefs';
import { NewBadge } from '@/components/NewBadge';
import { ContractorRules } from './ContractorRules';
import { CompanyDocumentTypes } from './CompanyDocumentTypes';
import { PartyTypeMap } from './PartyTypeMap';
import { CompanyOnboardingItems } from './CompanyOnboardingItems';
import { ContractorPerfThresholds } from './ContractorPerfThresholds';
import { MultiProjectSettings } from './MultiProjectSettings';
import { RagThresholds } from './RagThresholds';
import { CompanyScoreSettings } from './CompanyScoreSettings';
import { RecycleBinScreen } from './RecycleBin';
import { LinkHealthPanel } from './LinkHealthPanel';
import { FinalCheckPanel } from './FinalCheckPanel';
import { ExportSchedulesScreen } from './ExportSchedules';
import { MatrixCoverageScreen } from './MatrixCoverage';
import { ApprovalLimits } from './ApprovalLimits';
import { MatrixSimulateScreen } from './MatrixSimulate';
import { ApprovalLevelsScreen } from './ApprovalLevels';
import { AdvancedOpsScreen } from './AdvancedOps';
import { GecolHlcCounts } from './GecolHlcCounts';
import { Lists } from './Lists';
import StateKindColours from './StateKindColours'; // 0.15.99996 (own line)
import { RegisterColumns } from './RegisterColumns';
import { CustomRegisters } from './CustomRegisters';
import { IntakeForms } from './IntakeForms';
import { HistoricalWaiver } from './HistoricalWaiver';
import { SequenceSettings } from './SequenceSettings';
import { DataReset } from './DataReset';
import { SystemHealth } from './SystemHealth';
import { SettingsCoverage } from './SettingsCoverage';
import { ClientErrorSettings } from './ClientErrorSettings';
import { ApiPerfSettings } from './ApiPerfSettings';
import { TrainingModeSettings } from './TrainingMode';
import { AccessExplanationSettings } from './AccessExplanation';
import { AccessReviewSettings } from './AccessReview';
import { ProjectAuthoritySettings } from './ProjectAuthority';
import { ViewLogSettingsPage } from './ViewLog';
import { ConfigChanges } from './ConfigChanges';
import { StructureByTemplate } from './StructureByTemplate';
import { Imports, TemplateNoticeCard } from './Imports';
import { DuplicateRowsCard } from './DuplicateRows';
import { HeaderAliases } from './HeaderAliases';
import { SiteMerge } from './SiteMerge';
import { ContractorMerge } from './ContractorMerge';
import { KanbanWip } from './KanbanWip';
import { NumberSequences } from './NumberSequences';
import { Studio } from './studio/Studio';
import { SiteHubRegistersSettings } from './SiteHubRegistersSettings';
import { DashboardSettings } from './DashboardSettings';
import { GoalsSettings } from './GoalsSettings';
import { PmoAdvancedSettings } from './PmoAdvancedSettings';
import { PmoExportSettings } from './PmoExportSettings';
import { PmoReportsSettings } from './PmoReportsSettings';
import { PmoSettings } from './PmoSettings';
import { Identity } from './Identity';
import { ClientBrandingSettings, ClientFooterSettings, ClientTrialSettings } from './ClientSetup';
import { SecurityLocks } from './SecurityLocks';
import { SecurityPages } from './SecurityPages';
import { TrustSettings } from './TrustSettings';
import { PmoCycleSettings } from './PmoCycleSettings';
import { EmailInSettingsPage } from './EmailIn';
import { WarehouseLots } from './WarehouseLots';
import { FileLimitsSettings } from './FileLimitsSettings';
import { ScopedSettings } from './ScopedSettings';
import { PmoType } from './PmoType';
import { MeetingCarrySettings } from './MeetingCarrySettings';
import { SystemValues } from './SystemValues';
import { PmoPathSettings } from './PmoPathSettings';
import { RolloutPlanSettings } from './RolloutPlanSettings';
import { PmoBaselineSettings } from './PmoBaselineSettings';
import { PmoRiskSettings } from './PmoRiskSettings';
import { EnginesSettings } from './EnginesSettings';
import { SalesReadinessSettings } from './SalesReadinessSettings';
import { PmoFeaturesSettings } from './PmoFeaturesSettings';
import { OpsLimits } from './OpsLimits';
import { SchedulesSettings } from './SchedulesSettings';
import { SupportAccess } from './SupportAccess';
import { UpdaterSettings } from '../UpdaterCentre';
import { SupportCentre } from '../SupportCentre';
import { GuestAccess } from './GuestAccess';
import { NewDeviceCode } from './NewDeviceCode';
import { SigninBlockSettings } from './SigninBlock';
import { SsoSettings } from './SsoSettings';
import { ApiTokens } from './ApiTokens';
import { ExternalIntegrations } from './ExternalIntegrations';
import { IntegrationGlobalSettings } from './integration/GlobalSettings';
import { IntegrationLinkPolicies } from './integration/LinkPolicies';
import { IntegrationTemplates } from './integration/Templates';
import { IntegrationIdentities } from './integration/Identities';
import { IntegrationOwnership } from './integration/Ownership';
import { IntegrationMapping } from './integration/Mapping';
import { Passkeys } from './Passkeys';
import { DisplaySettings } from './DisplaySettings';
import { PmSchedulesSettings } from './PmSchedulesSettings';
import { DailyPlanSettings } from './DailyPlanSettings';
import { KnowledgeBaseSettings } from './KnowledgeBaseSettings';
import { MotionSettings } from './MotionSettings';
import { AlertRules } from './AlertRules';
import { WarrantyDefaultMonths } from './WarrantyDefaultMonths';
import { DraftRegion } from '@/components/DraftRegion';
import { WeatherSettings } from './WeatherSettings';
import { LinkTriggers } from './LinkTriggers';
import { AutomationCentre, AutomationReliability } from './AutomationCentre';
import { AutomationSuite } from '../AutomationSuite';
import { Orchestration } from './Orchestration';
import { AutomationFlows } from './AutomationFlows';
import { AlertSettingsPanel } from './AlertSettings';
import { PEOPLE_TABS, peopleTabAllowed } from '@/lib/peopleTabs';
import { TemplateMappingPanel } from '../TemplateMapping';
import { LoginPageSettings } from './LoginPage';
import { CapacitySettings } from './CapacitySettings';
import { PmoDemandSettings } from './PmoDemandSettings';
import { MediaSettingsScreen } from './MediaSettings';
import { MediaGeoSettingsCard } from './MediaGeoSettings';
import { PhotoProofSettingsCard } from './PhotoProofSettings';
import { PhotoRulesSettingsCard } from './PhotoRulesSettings';
import { DataQualityScreen } from './DataQuality';
import { DataHubSettings } from './DataHubSettings';
import { ConnectMobileSettings } from './ConnectMobileSettings';
import { FieldPwaSettings } from './FieldPwaSettings';
import { AttendanceSettings } from './AttendanceSettings';
import { TimeTrackingSettings } from './TimeTrackingSettings';
import { FieldFormsSettings } from './FieldFormsSettings';
import { MapSettings } from './MapSettings';
import { FinanceBudgets } from './FinanceBudgets';
import { PmoFinanceSettings } from './PmoFinanceSettings';
import { StartChecklist } from './StartChecklist';
import { FinanceHubSettings } from './FinanceHubSettings';
import { ContractLifecycleSettings } from './ContractLifecycleSettings';
import { PmoIntegrationSettings } from './PmoIntegrationSettings';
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
import { BiFeed } from './BiFeed';
import { MaskedFields } from './MaskedFields';
import { ChangePreviewSwitch } from '@/components/ChangePreview';
import { SettingsSearch, WhereUsed } from './SettingsSearch';
import { SectionImpacts } from './SettingImpact';
import { formatGroupValue, useGroupValues } from '@/api/settingsLiveValues';
import { CopySettingLinkButton, SettingNoAccess, useSettingDeepLink } from './SettingDeepLink';
import { buildSettingDeepLink, parseSettingHash, sectionSettingKey } from './settingsDeepLink';
import { SettingsBundle } from './SettingsBundle';
import { SettingsSystem } from './SettingsSystem';
import { RowWhereUsed } from './RowWhereUsed';
import { ApprovalEngineSettings } from './ApprovalEngineSettings';
import { GovernanceTailoringSettings } from '../governance/GovernanceTailoringSettings';
import { MethodologySettings } from '../agile/MethodologySettings';
import { ClientSetupMigrationImport } from './ClientSetupMigrationImport';
import { ClientSetupChecklist } from './ClientSetupChecklist';
import { Day0Wizard, SectorBlueprints } from './Day0Blueprints';
import { CollapsibleGroupCard, MobileNavDrawer, ReadMark, SettingsSidebar } from './SettingsSidebar';
import { RecentChanges } from './RecentChanges';
import { markSectionRead, resolveSettingsHome, sanitizeSettingsSidebar, toggleCollapsed, useSaveSettingsSidebar, useSettingsSidebar } from '@/api/settingsSidebar';
import type { SettingsSidebarPrefs, SettingsSearchMatchCounts } from '@/api/settingsSidebar';
import { SettingsHome } from './SettingsHome';
import { SettingsGroupPage } from './SettingsGroupPage';
import { SETTINGS_TABS, type SettingsTab } from './settingsTabs';
import { SETTINGS_GROUPS } from './settingsGroups';
import { settingsTabPages, useSecurityVisible, useSettingsMode, visibleSettingsTabs } from './settingsVisibility';

export { SETTINGS_TABS } from './settingsTabs';
import { SettingsSaveBar } from './SettingsSaveBar';
import { SettingsUnsavedBanner } from './SettingsSaveBar';
import { createRecorder } from '@/lib/controlChanges';
import { useDirtyKey } from '@/lib/unsavedGuard';
import { useSettingsStars } from '@/lib/settingsStars';
import { useProductNameText } from '@/lib/useProductName';
import { ContractorsPortalSettingsCard, DocumentEngineSettingsCard, MasterOrderStatusCard, NotifyAdminsCooldownCard, QrLabelsSettingsCard, RequireMfaCard } from './RegistryKeyCards';
import { SettingsRegistryScreen } from './SettingsRegistry';
import { ExternalServicesSettings } from './ExternalServicesSettings';
import { SettingsHealth } from './SettingsHealth';
import { ReportLibrarySettings } from './ReportLibrarySettings';
import { ReportCatalogueSettings } from './ReportCatalogueSettings';
import { SystemFooter } from '@/components/SystemFooter';
import { PmoBenefitsSettings } from './PmoBenefitsSettings';
import { PmoWbsSettings } from './PmoWbsSettings';
import { PmoAllocationSettings } from './PmoAllocationSettings';
import { PmoMetricsSettings } from './PmoMetricsSettings';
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
  // Connect (the 2026-12-02 communication program): Chat and Channels settings live here; Mail, Meetings, Calls and Attendance join with their modules
  { key: 'connect', sections: [{ key: 'messaging' }, { key: 'channels' }, { key: 'announcements', adminOnly: true }, { key: 'meetings' }] },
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
  // Site Hub slice 1 (decision 450): the Master column menus and the Site Hub lists are defined in Settings > Registers alone.
  site360: 'registers/columns?register=stream:design_acq',
  'site360-columns': 'registers/columns?register=stream:design_acq',
  // 141 (Coding 2): the two old Settings doors whose links were corrected in #4426 keep working as redirects
  // to the one canonical Settings door, like /perf/settings and /settings/engines-hub in App.tsx. The short
  // forms (/settings/automation, /settings/ai/write) reach these through the SettingsAlias in App.tsx.
  automation: 'alerts/automation',
  'ai/write': 'ai/config',
};

/** N-050: a security settings page for a role that may not see it. The API answers 403 the same way; this is the UI half of the same rule. */
function RequireSecurity({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const visible = useSecurityVisible();
  if (!visible) return <p className="card p-4 text-mute" data-testid="security-blocked">{t('settings.security_blocked')}</p>;
  return <>{children}</>;
}

function Layout() {
  const { t } = useTranslation();
  useSettingDeepLink();
  // Client identity (Settings > Identity, ui.product_name) captions the shell; the value itself is never changed here.
  const productName = useProductNameText();
  const secVisible = useSecurityVisible();
  const { mode, set, busy } = useSettingsMode();
  const prefs = useSettingsSidebar();
  const save = useSaveSettingsSidebar();
  const [mobileOpen, setMobileOpen] = useState(false);
  const me = useMe(true);
  const { pathname } = useLocation();
  const { tabs: changedTabs } = useChangedSections();
  const sysPrefs = useSettingsPrefs();
  const tabs = visibleSettingsTabs(mode, secVisible);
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
  const body = useRef<HTMLDivElement>(null);
  const rec = useRef<ReturnType<typeof createRecorder> | null>(null);
  const dirtyKey = useDirtyKey();
  const [epoch, setEpoch] = useState(0);
  const [, setTick] = useState(0);
  useEffect(() => {
    const el = body.current;
    if (!el) return undefined;
    const r = createRecorder(el, [t('settings.val_on'), t('settings.val_off')], () => setTick((n) => n + 1));
    rec.current = r;
    return () => { r.stop(); rec.current = null; };
  }, [t]);
  // nothing dirty any more (saved, discarded or left): the old values start again from the next change
  useEffect(() => { if (!dirtyKey) rec.current?.clear(); }, [dirtyKey]);
  const onSecurity = /^\/admin\/settings\/security(\/|$)/.test(pathname);
  const onHome = /^\/admin\/settings\/?$/.test(pathname);
  const countOf = (tab: SettingsTab) => tab.sections.filter((s) => !s.adminOnly || me.data?.is_system_admin).length;
  // "/" jumps to the search, unless the person is typing somewhere.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey) return;
      const el = e.target as HTMLElement | null;
      if (el && (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName) || el.getAttribute('role') === 'combobox')) return;
      const box = document.getElementById('settings-search-input');
      if (box) { e.preventDefault(); box.focus(); }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);
  return (
    <div data-testid="page-settings">
      <h1 className="text-2xl font-bold">{t('nav.admin.settings')}</h1>
      <p className="text-sm text-mute" data-testid="settings-identity">{productName}</p>
      <ChangePreviewSwitch />
      <div className="mt-3 flex flex-col gap-4 md:flex-row">
        <aside className="carbon-settings-aside w-full shrink-0 space-y-3 self-start p-3 md:sticky md:top-4 md:w-60" data-testid="settings-aside">
          {!onHome && <SettingsSearch />}
          {mobileCollapsed && (
            <button type="button" className="btn px-2 py-1 text-xs md:hidden" data-testid="settings-mobile-menu" aria-expanded={mobileOpen} onClick={() => setMobileOpen((v) => !v)}>
              {t('settingsSidebar.mobile_menu')}
            </button>
          )}
          <div className={mobileCollapsed ? 'hidden space-y-3 md:block' : 'space-y-3'}>
            <SettingsSidebar tabs={tabs} countOf={countOf} changedTabs={sysPrefs.showChangedDots ? changedTabs : new Set<string>()} />
            <button type="button" className="btn px-2 py-1 text-xs" data-testid="settings-mode-toggle" data-mode={mode} disabled={busy} aria-pressed={mode === 'advanced'} onClick={() => set(mode === 'basic' ? 'advanced' : 'basic')}>
              {t(mode === 'basic' ? 'settings.mode_show_advanced' : 'settings.mode_hide_advanced')}
            </button>
            <button type="button" className="btn ms-1 px-2 py-1 text-xs" data-testid="settings-home-toggle" disabled={!prefs.data || save.isPending} aria-pressed={homeOn} onClick={() => savePrefs({ ...sidebar, home: homeOn ? 'default' : 'last_section' })}>
              {t('settingsSidebar.home_last_section')}
            </button>
          </div>
          <MobileNavDrawer open={mobileOpen && mobileCollapsed} onClose={() => setMobileOpen(false)} title={t('nav.admin.settings')}>{tabLinks}</MobileNavDrawer>
        </aside>
        <div className="carbon-settings-panel min-w-0 flex-1 space-y-3 p-4" ref={body} data-sui-bar={!onSecurity ? '' : undefined}>
          {!onSecurity && <SettingsUnsavedBanner />}
          <Fragment key={epoch}><Outlet /></Fragment>
          {!onSecurity && <SettingsSaveBar onDiscard={() => { rec.current?.clear(); setEpoch((n) => n + 1); }} getRecorded={() => rec.current?.list() ?? []} />}
        </div>
      </div>
    </div>
  );
}

/** Star or unstar the open section: starred sections are listed on the start page. Personal, kept on the server. */
function StarSection({ id }: { id: string }) {
  const { t } = useTranslation();
  const [stars, toggle] = useSettingsStars();
  const on = stars.includes(id);
  return (
    <button type="button" className="btn px-2 py-1 text-xs" aria-pressed={on} data-testid="settings-star" onClick={() => toggle(id)}>
      <Star size={12} aria-hidden className={`me-1 inline ${on ? 'fill-current' : ''}`} />{t(on ? 'settings.unstar' : 'settings.star')}
    </button>
  );
}

/** A tab with sections: a small sub-navigation, then the section. System-admin-only sections are hidden from others. */
function TabFrame({ tab }: { tab: string }) {
  const { t } = useTranslation();
  const me = useMe(true);
  const secVisible = useSecurityVisible();
  const { sections: changedSections } = useChangedSections();
  const sysPrefs = useSettingsPrefs();
  const def = SETTINGS_TABS.find((x) => x.key === tab);
  const sections = (def?.sections ?? []).filter((s) => !s.adminOnly || me.data?.is_system_admin);
  const location = useLocation();
  const section = location.pathname.split('/')[4] ?? '';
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
  useEffect(() => { if (section) writeLastSettingsSection(`${tab}/${section}`); }, [location.pathname, section, tab]);
  const deepKey = parseSettingHash(location.hash);
  if (tab === 'security' && !secVisible) {
    // A deep link into a tab this role may not open shows the no-access notice and never the setting or its value.
    if (deepKey) return <SettingNoAccess />;
    return <p className="card p-4 text-mute" data-testid="security-blocked">{t('settings.security_blocked')}</p>;
  }
  // A deep link to a setting of a section this role may not open shows the no-access notice and never the setting or its value.
  const sectionDef = def?.sections.find((s) => s.key === section);
  if (deepKey && sectionDef?.adminOnly && me.data && !me.data.is_system_admin) return <SettingNoAccess />;
  return (
    // The Security tab keeps its own controls exactly as they are: the redesign (switch look, banners, countdown) does not touch security settings.
    <div data-sui-skip={tab === 'security' ? '' : undefined} data-testid={`settings-frame-${tab}`} data-settings-section={section ? `${tab}/${section}` : tab} data-setting-key={sectionSettingKey(tab, section || null)}>
      <nav className="mb-3 flex gap-1 overflow-x-auto border-b border-line" aria-label={t(`settings.tab_${tab}`)} data-testid={`settings-tabs-${tab}`}>
        {sections.map((s) => {
          const sid = `${tab}/${s.key}`;
          return (
            <NavLink key={s.key} to={`/admin/settings/${tab}/${s.key}`} data-testid={`settings-section-${tab}-${s.key}`} className="sui-tab-link">
              {t(`settings.section_${tab}_${s.key}`)}{read.includes(sid) && <ReadMark label={t('settingsSidebar.read')} />}{sysPrefs.showChangedDots && changedSections.has(sid) && <span aria-label={t('settings.changed')} title={t('settings.changed')} data-testid={`settings-section-changed-${tab}-${s.key}`} className="ms-1 inline-block h-2 w-2 rounded-full bg-accent" />}{tab === 'screens' && s.key === 'interface' && <NewBadge feature="interface-settings" />}
            </NavLink>
          );
        })}
        {section && <span className="ms-auto"><CopySettingLinkButton group={tab} section={section} /></span>}
      </nav>
      {section && <span className="mb-3 flex flex-wrap items-start gap-2"><StarSection id={`${tab}/${section}`} /><CopySettingLinkButton group={tab} section={section} /></span>}
      <WhereUsed id={`${tab}/${section}`} />
      <SectionImpacts tab={tab} section={section} />
      {/* R3-6: a draft of what is typed on a Settings page, except the security tab (nothing of it is kept in the browser) */}
      {tab === 'security' ? <Outlet /> : <DraftRegion id={`settings.${tab}.${section}`} scope="settings"><Outlet /></DraftRegion>}
      <div className="mt-8"><SystemFooter surface="settings" /></div>
    </div>
  );
}

/** Keeps the search and hash of an old URL, so `register-columns?register=gecol` still opens that register. */
function LegacyRedirect({ to }: { to: string }) {
  const { search, hash } = useLocation();
  const [path, query] = to.split('?');
  return <Navigate to={{ pathname: `/admin/settings/${path}`, search: search || (query ? `?${query}` : ''), hash }} replace />;
}

/** All settings: every tab with its sections, grouped under its hub (Core, Experience, Administration, PMO) so the whole catalogue reads by function, not as one flat row. Every visible tab sits in exactly one hub; system-admin-only sections are hidden from others. */
function SettingsIndex({ matchCounts }: { matchCounts?: SettingsSearchMatchCounts }) {
  const { t } = useTranslation();
  const me = useMe(true);
  const secVisible = useSecurityVisible();
  const { mode } = useSettingsMode();
  const { sections: changedSections } = useChangedSections();
  const values = useGroupValues();
  const sysPrefs = useSettingsPrefs();
  // C2-9: each group folds; the search match counts (C2-2) ride on the folded groups so folding never hides results.
  const prefs = useSettingsSidebar();
  const save = useSaveSettingsSidebar();
  const sidebar = sanitizeSettingsSidebar(prefs.data?.settings_sidebar);
  const collapsed = sidebar.collapsed ?? [];
  const read = sidebar.read ?? [];
  const visible = visibleSettingsTabs(mode, secVisible);
  const isAdmin = !!me.data?.is_system_admin;
  // All settings, grouped by the functional hubs (Core, Experience, Administration, PMO): every tab card keeps its
  // sections, deep links, live group value and fold state, listed under the one hub it belongs to.
  return (
    <div className="space-y-6" data-testid="settings-index">
      {/* C2-6: the recent-changes list of the settings home page (last 7 days, excluding my changes, filtered on the server). */}
      <RecentChanges />
      {SETTINGS_GROUPS.map((g) => {
        const tabs = g.tabs.map((k) => visible.find((x) => x.key === k)).filter((x): x is SettingsTab => !!x);
        if (tabs.length === 0) return null;
        const pages = tabs.reduce((n, tab) => n + settingsTabPages(tab, isAdmin), 0);
        return (
          <section key={g.key} className="space-y-3" aria-labelledby={`settings-index-hub-${g.key}`} data-testid={`settings-index-group-${g.key}`}>
            <h2 id={`settings-index-hub-${g.key}`} className="text-lg font-bold">
              <NavLink to={`/admin/settings/group/${g.key}`} className="hover:underline" data-testid={`settings-index-group-link-${g.key}`}>{t(`settings.group_${g.key}`)}</NavLink>
              <span className="ms-2 text-xs font-normal text-mute" data-testid={`settings-index-group-count-${g.key}`}>{t('settings.hub_count', { tabs: tabs.length, pages })}</span>
            </h2>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {tabs.map((tab) => {
                const sections = tab.sections.filter((s) => !s.adminOnly || me.data?.is_system_admin);
                const isCollapsed = collapsed.includes(tab.key);
                const live = formatGroupValue(t, values.data?.tabs[tab.key]?.value ?? null);
                return (
                  <CollapsibleGroupCard
                    key={tab.key}
                    id={tab.key}
                    testIdPrefix="settings-index"
                    title={t(`settings.tab_${tab.key}`)}
                    description={t(`settings.index_${tab.key}`)}
                    matchCount={matchCounts?.[tab.key]}
                    value={live}
                    collapsed={isCollapsed}
                    onToggle={() => {
                      if (!prefs.data || save.isPending) return;
                      save.mutate({ version: prefs.data.version, settings_sidebar: { ...sidebar, collapsed: toggleCollapsed(collapsed, tab.key) } });
                    }}
                  >
                    <h3 className="font-bold"><NavLink to={buildSettingDeepLink(tab.key, null)} className="hover:underline">{t(`settings.tab_${tab.key}`)}</NavLink></h3>
                    {live && <p className="text-xs font-semibold" data-testid={`settings-index-${tab.key}-value`}>{live}</p>}
                    {sections.length > 0 && (
                      <ul className="flex flex-wrap gap-1">
                        {sections.map((s) => {
                          const sid = `${tab.key}/${s.key}`;
                          return (
                            <li key={s.key}>
                              <NavLink to={buildSettingDeepLink(tab.key, s.key)} data-testid={`settings-index-${tab.key}-${s.key}`} className="btn px-2 py-1 text-xs">
                                {t(`settings.section_${tab.key}_${s.key}`)}{read.includes(sid) && <ReadMark label={t('settingsSidebar.read')} />}{sysPrefs.showChangedDots && changedSections.has(sid) && <span aria-label={t('settings.changed')} title={t('settings.changed')} data-testid={`settings-index-changed-${tab.key}-${s.key}`} className="ms-1 inline-block h-2 w-2 rounded-full bg-accent" />}
                              </NavLink>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </CollapsibleGroupCard>
                );
              })}
            </div>
          </section>
        );
      })}
    </div>
  );
}

/** The Settings home: the last visited section when the user chose it, else the Settings home page. A hidden last section falls back to the default home. */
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
  return target ? <Navigate to={target} replace /> : <DefaultSettingsRoute />;
}

/** The first page of Settings follows the default-page preference (migration 10182): Start and All open the index (the start page itself lands with S2-4), Last reopens the last section the user visited. */
function DefaultSettingsRoute() {
  const sysPrefs = useSettingsPrefs();
  const last = readLastSettingsSection();
  if (sysPrefs.defaultPage === 'last' && last) return <Navigate to={last} replace />;
  if (sysPrefs.defaultPage === 'all') return <Navigate to="all" replace />;
  return <SettingsHome />;
}

/** Settings > Access: the People screens (Users, Roles, ...) listed with what each one holds. Each opens only for people who may open it. */
function AccessHub() {
  const { t } = useTranslation();
  const me = useMe(true);
  return (
    <div data-settings-section="access" data-setting-key="access">
      <span className="mb-3 block"><CopySettingLinkButton group="access" section={null} /></span>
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
    </div>
  );
}


// 141: the former standalone settings doors live inside the one Settings door now
// (/perf/settings and /settings/engines-hub redirect here from App.tsx).
const PerfSettings = lazy(() => import('@/pages/PerfSettings').then((m) => ({ default: m.PerfSettings })));
const EnginesHubPage = lazy(() => import('@/pages/EnginesHubPage').then((m) => ({ default: m.EnginesHubPage })));

/** Mounted at `admin/settings/*`. */
export function SettingsRoutes() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<SettingsHomeRedirect />} />
        <Route path="all" element={<SettingsIndex />} />
        <Route path="integration" element={<TabFrame tab="integration" />}>
          <Route index element={<Navigate to="global" replace />} />
          <Route path="global" element={<IntegrationGlobalSettings />} />
          <Route path="links" element={<IntegrationLinkPolicies />} />
          <Route path="templates" element={<IntegrationTemplates />} />
          <Route path="identities" element={<IntegrationIdentities />} />
          <Route path="ownership" element={<IntegrationOwnership />} />
          <Route path="mapping" element={<IntegrationMapping />} />
        </Route>
        <Route path="group/:g" element={<SettingsGroupPage />} />
        <Route path="ai" element={<TabFrame tab="ai" />}>
          <Route index element={<Navigate to="config" replace />} />
          <Route path="config" element={<AiSettings />} />
        </Route>
        <Route path="access" element={<AccessHub />} />
        <Route path="connect" element={<TabFrame tab="connect" />}>
          <Route index element={<Navigate to="messaging" replace />} />
          <Route path="messaging" element={<MessagingSettings />} />
          <Route path="channels" element={<ChannelsSettings />} />
          <Route path="reactions" element={<ReactionsSettings />} />
          <Route path="search" element={<ConnectSearchSettings />} />
          <Route path="pins" element={<ConnectPinsSettings />} />
          <Route path="channel-threads" element={<ConnectChannelThreadsSettings />} />
          <Route path="presence" element={<ConnectPresenceSettings />} />
          <Route path="link-previews" element={<ConnectLinkPreviewsSettings />} />
          <Route path="drafts" element={<ConnectDraftsSettings />} />
          <Route path="ask" element={<><AskSettings /><ConnectAskSettings /></>} />
          <Route path="external" element={<ConnectExternalSettings />} />
          <Route path="advanced" element={<ConnectAdvancedSettings />} />
          <Route path="meetings" element={<MeetingsSettings />} />
          <Route path="mobile" element={<ConnectMobileSettings />} />
        </Route>
        <Route path="identity" element={<div data-settings-section="identity" data-setting-key="identity"><span className="mb-3 block"><CopySettingLinkButton group="identity" section={null} /></span><WhereUsed id="identity" /><RowWhereUsed row="identity" /><Identity /></div>} />
        <Route path="client-setup" element={<TabFrame tab="client-setup" />}>
          <Route index element={<Navigate to="branding" replace />} />
          <Route path="branding" element={<ClientBrandingSettings />} />
          <Route path="trial" element={<ClientTrialSettings />} />
          <Route path="footer" element={<ClientFooterSettings />} />
          <Route path="import" element={<ClientSetupMigrationImport />} />
          <Route path="checklist" element={<ClientSetupChecklist />} />
          <Route path="day0" element={<Day0Wizard />} />
        </Route>
        <Route path="screens" element={<TabFrame tab="screens" />}>
          <Route index element={<Navigate to="dashboard" replace />} />
          <Route path="dashboard" element={<><DashboardScreenSettings /><DashboardSettings /><DashNumberFormatSettings /><DashEmptyStateSettings /><DashDefaultFilterSettings /><DashCompareAllSettings /><DashKeyboardSettings /><DashPrintSettings /></>} />
          <Route path="tables" element={<DisplaySettings />} />
          <Route path="records" element={<OpenRecordSettings />} />
          <Route path="daily-plan" element={<DailyPlanSettings />} />
          <Route path="knowledge-base" element={<KnowledgeBaseSettings />} />
          <Route path="goals" element={<GoalsSettings />} />
          <Route path="pm-schedules" element={<PmSchedulesSettings />} />
          <Route path="motion" element={<MotionSettings />} />
          <Route path="perf" element={<Suspense fallback={null}><PerfSettings /></Suspense>} />
          <Route path="login" element={<LoginPageSettings />} />
          <Route path="capacity" element={<CapacitySettings />} />
          <Route path="pmo-demand" element={<PmoDemandSettings />} />
          <Route path="pmo-risk" element={<PmoRiskSettings />} />
          <Route path="interface" element={<><InterfaceSettings /><RowQuickSettings /></>} />
          <Route path="data-hub" element={<DataHubSettings />} />
          <Route path="field-mode" element={<FieldPwaSettings />} />
          <Route path="attendance" element={<AttendanceSettings />} />
          <Route path="time-tracking" element={<TimeTrackingSettings />} />
          <Route path="field-forms" element={<FieldFormsSettings />} />
          <Route path="map" element={<MapSettings />} />
          <Route path="voice" element={<VoiceSettings />} />
          <Route path="projects" element={<MultiProjectSettings />} />
          <Route path="weather" element={<WeatherSettings />} />
          <Route path="marketplace" element={<Marketplace />} />
          <Route path="marketplace-approvals" element={<MarketplaceApprovals />} />
          <Route path="rag" element={<RagThresholds />} />
          <Route path="finance-hub" element={<><FinanceHubSettings /><FinanceBudgets /><PmoFinanceSettings /></>} />
          <Route path="pmo-integration" element={<PmoIntegrationSettings />} />
          <Route path="wbs" element={<PmoWbsSettings />} />
          <Route path="contract-lifecycle" element={<ContractLifecycleSettings />} />
          <Route path="pmo-benefits" element={<PmoBenefitsSettings />} />
          <Route path="pmo-allocation" element={<PmoAllocationSettings />} />
        </Route>
        <Route path="pmo" element={<TabFrame tab="pmo" />}>
          <Route index element={<Navigate to="overview" replace />} />
          <Route path="overview" element={<PmoSettings />} />
          <Route path="export" element={<PmoExportSettings />} />
          <Route path="allocation" element={<PmoAllocationSettings />} />
          <Route path="reports" element={<PmoReportsSettings />} />
          <Route path="advanced" element={<PmoAdvancedSettings />} />
          <Route path="cycle" element={<PmoCycleSettings />} />
          <Route path="methodology-agile" element={<MethodologySettings />} />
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
          <Route path="policy" element={<><RowWhereUsed row="notifications-policy" /><Notifications /><NotifyAdminsCooldownCard /></>} />
          <Route path="threads" element={<CommentThreadsSettings />} />
          <Route path="mail" element={<><MailPolicy /><MailKinds /><EmailChannelSettings /></>} />
          <Route path="connect/messaging" element={<MessagingSettings />} />
          <Route path="connect/channels" element={<ChannelsSettings />} />
          <Route path="connect/reactions" element={<ReactionsSettings />} />
          <Route path="connect/search" element={<ConnectSearchSettings />} />
          <Route path="connect/pins" element={<ConnectPinsSettings />} />
          <Route path="connect/channel-threads" element={<ConnectChannelThreadsSettings />} />
          <Route path="connect/presence" element={<ConnectPresenceSettings />} />
          <Route path="connect/link-previews" element={<ConnectLinkPreviewsSettings />} />
          <Route path="connect/drafts" element={<ConnectDraftsSettings />} />
          <Route path="connect/ask" element={<ConnectAskSettings />} />
          <Route path="connect/external" element={<ConnectExternalSettings />} />
          <Route path="connect/meetings" element={<MeetingsSettings />} />
          <Route path="connect/announcements" element={<AnnouncementAnalytics />} />
          <Route path="mail" element={<><MailPolicy /><MailKinds /></>} />
          <Route path="expiry" element={<ExpiryRadar />} />
          <Route path="automation" element={<AutomationCentre />} />
          <Route path="automation-suite" element={<AutomationSuite />} />
          <Route path="automation-flows" element={<AutomationFlows />} />
          <Route path="automation-reliability" element={<AutomationReliability />} />
          <Route path="sector-blueprints" element={<SectorBlueprints />} />
          <Route path="orchestration" element={<Orchestration />} />
          <Route path="outbound" element={<OutboundSettings />} />
          <Route path="inbound" element={<InboundSettings />} />
          <Route path="access-requests" element={<AccessRequestTexts />} />
          <Route path="rules" element={<AlertRules />} />
          <Route path="triggers" element={<LinkTriggers />} />
          <Route path="push" element={<WebPushSettings />} />
          <Route path="approval-engine" element={<ApprovalEngineSettings />} />
          <Route path="governance-tailoring" element={<GovernanceTailoringSettings />} />
        </Route>
        <Route path="workflow" element={<TabFrame tab="workflow" />}>
          <Route index element={<Navigate to="editor" replace />} />
          <Route path="editor" element={<Studio />} />
          <Route path="columns" element={<LegacyRedirect to="registers/columns?register=stream:design_acq" />} />
          <Route path="sequence" element={<SequenceSettings />} />
          <Route path="freeze" element={<Freeze />} />
          <Route path="idle" element={<Idle />} />
          <Route path="board" element={<KanbanWip />} />
          <Route path="coverage" element={<MatrixCoverageScreen />} />
          <Route path="simulate" element={<MatrixSimulateScreen />} />
          <Route path="levels" element={<ApprovalLevelsScreen />} />
          <Route path="approval-limits" element={<ApprovalLimits />} />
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
          <Route path="site-hub" element={<SiteHubRegistersSettings />} />
          <Route path="custom" element={<CustomRegisters />} />
          <Route path="intake" element={<IntakeForms />} />
          <Route path="lists" element={<Lists />} />
          <Route path="state-colours" element={<StateKindColours />} />
          <Route path="warehouse-lots" element={<WarehouseLots />} />
          <Route path="qr-labels" element={<QrLabelsSettingsCard />} />
          <Route path="link-health" element={<LinkHealthPanel />} />
          <Route path="final-check" element={<FinalCheckPanel />} />
          <Route path="recycle" element={<RecycleBinScreen />} />
          <Route path="contractors" element={<><ContractorRules /><PartyTypeMap /><CompanyDocumentTypes /><CompanyOnboardingItems /><ContractorPerfThresholds /><CompanyScoreSettings /><WarrantyDefaultMonths /><ContractorsPortalSettingsCard /></>} />
          <Route path="gecol" element={<GecolOrderWarnings />} />
          <Route path="derive" element={<DeriveRulesScreen />} />
          <Route path="ready" element={<ReadyNotifyRulesScreen />} />
          <Route path="team-scope" element={<TeamScopeMatch />} />
          <Route path="acceptance" element={<AcceptanceSettings />} />
          <Route path="issue-map" element={<IssueTaskMap />} />
          <Route path="entity-kinds" element={<EntityKindsSettings />} />
          <Route path="link-types" element={<LinkTypesSettings />} />
          <Route path="file-sources" element={<FileSourcesSettings />} />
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
          <Route path="legal-holds" element={<LegalHoldsSettings />} />
          <Route path="search" element={<DocumentSearchIndex />} />
          </Route>
        <Route path="data" element={<TabFrame tab="data" />}>
          <Route index element={<Navigate to="imports" replace />} />
          <Route path="imports" element={<><Imports /><DocumentEngineSettingsCard /><TemplateNoticeCard /><DuplicateRowsCard /><SiteMerge /><ContractorMerge /><HeaderAliases /><MasterOrderStatusCard /></>} />
          <Route path="mapping" element={<TemplateMappingPanel />} />
          <Route path="engines-hub" element={<Suspense fallback={null}><EnginesHubPage /></Suspense>} />
          <Route path="historical" element={<HistoricalWaiver />} />
          <Route path="counts" element={<GecolHlcCounts />} />
          <Route path="export" element={<ExportSchedulesScreen />} />
          <Route path="document-engine" element={<DocumentEngineSettingsCard />} />
          <Route path="bi" element={<BiFeed />} />
          <Route path="bundle" element={<SettingsBundle />} />
          <Route path="masking" element={<MaskedFields />} />
          <Route path="structure" element={<StructureByTemplate />} />
          <Route path="start" element={<StartChecklist />} />
          <Route path="quality" element={<DataQualityScreen />} />
          <Route path="reset" element={<DataReset />} />
          <Route path="health" element={<SystemHealth />} />
          <Route path="pmo-metrics" element={<PmoMetricsSettings />} />
          <Route path="coverage" element={<SettingsCoverage />} />
          <Route path="client-errors" element={<ClientErrorSettings />} />
          <Route path="api-perf" element={<ApiPerfSettings />} />
          <Route path="training" element={<TrainingModeSettings />} />
          <Route path="schedules" element={<SchedulesSettings />} />
          <Route path="file-limits" element={<FileLimitsSettings />} />
          <Route path="scoped" element={<ScopedSettings />} />
          <Route path="pmo-type" element={<PmoType />} />
          <Route path="values" element={<SystemValues />} />
          <Route path="pmo-baseline" element={<PmoBaselineSettings />} />
          <Route path="engines" element={<EnginesSettings />} />
          <Route path="registry" element={<SettingsRegistryScreen />} />
          <Route path="sales" element={<SalesReadinessSettings />} />
          <Route path="pmo-path" element={<PmoPathSettings />} />
          <Route path="rollout-plan" element={<RolloutPlanSettings />} />
          <Route path="features" element={<PmoFeaturesSettings />} />
          <Route path="system" element={<SettingsSystem />} />
          <Route path="updater" element={<UpdaterSettings />} />
          <Route path="changes" element={<ConfigChanges />} />
                  <Route path="pmo-export" element={<PmoExportSettings />} />
                  <Route path="external-services" element={<ExternalServicesSettings />} />
                  <Route path="settings-health" element={<SettingsHealth />} />
                  <Route path="report-library" element={<ReportLibrarySettings />} />
                  <Route path="report-catalogue" element={<ReportCatalogueSettings />} />
          <Route path="engines" element={<EnginesSettings />} />
        </Route>
        <Route path="security" element={<TabFrame tab="security" />}>
          <Route index element={<Navigate to="staff" replace />} />
          <Route path="staff" element={<RequireSecurity><StaffVisibility /></RequireSecurity>} />
          <Route path="retention" element={<RequireSecurity><RowWhereUsed row="retention" /><Retention /></RequireSecurity>} />
          <Route path="dlp" element={<RequireSecurity><Dlp /></RequireSecurity>} />
          <Route path="locks" element={<RequireSecurity><SecurityLocks /></RequireSecurity>} />
          <Route path="limits" element={<RequireSecurity><RowWhereUsed row="ops-limits" /><OpsLimits /></RequireSecurity>} />
          <Route path="alerts" element={<RequireSecurity><AlertSettingsPanel /></RequireSecurity>} />
          <Route path="support" element={<RequireSecurity><SupportAccess /></RequireSecurity>} />
          <Route path="support-centre" element={<SupportCentre />} />
          <Route path="newdevice" element={<RequireSecurity><NewDeviceCode /></RequireSecurity>} />
          <Route path="passkeys" element={<RequireSecurity><><Passkeys /><RequireMfaCard /></></RequireSecurity>} />
          <Route path="pages" element={<RequireSecurity><SecurityPages /></RequireSecurity>} />
          <Route path="trust" element={<RequireSecurity><TrustSettings /></RequireSecurity>} />
          <Route path="staff" element={<StaffVisibility />} />
          <Route path="retention" element={<Retention />} />
          <Route path="dlp" element={<Dlp />} />
          <Route path="locks" element={<SecurityLocks />} />
          <Route path="limits" element={<OpsLimits />} />
          <Route path="alerts" element={<AlertSettingsPanel />} />
          <Route path="support" element={<SupportAccess />} />
          <Route path="support-centre" element={<SupportCentre />} />
          <Route path="guests" element={<GuestAccess />} />
          <Route path="newdevice" element={<NewDeviceCode />} />
          <Route path="passkeys" element={<><Passkeys /><RequireMfaCard /></>} />
          <Route path="signinblock" element={<SigninBlockSettings />} />
          <Route path="sso" element={<RequireSecurity><SsoSettings /></RequireSecurity>} />
          <Route path="explain" element={<AccessExplanationSettings />} />
          <Route path="project-authority" element={<RequireSecurity><ProjectAuthoritySettings /></RequireSecurity>} />
          <Route path="review" element={<AccessReviewSettings />} />
          <Route path="viewlog" element={<ViewLogSettingsPage />} />
          <Route path="tokens" element={<ApiTokens />} />
          <Route path="integrations" element={<ExternalIntegrations />} />
          <Route path="emailin" element={<EmailInSettingsPage />} />
        </Route>
        {Object.entries(LEGACY_SETTINGS_PATHS).map(([old, to]) => <Route key={old} path={old} element={<LegacyRedirect to={to} />} />)}
      </Route>
    </Routes>
  );
}
