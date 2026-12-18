import { Fragment, lazy, Suspense, useEffect, useRef, useState, type ReactNode } from 'react';
import { ScreenSkeleton } from '@/components/States';
import { Star } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { NavLink, Navigate, Outlet, Route, Routes, useLocation } from 'react-router-dom';
/* Section screens load as their own chunks when their route opens (N-020): the Settings shell, sidebar and search stay in this chunk, so opening Settings no longer downloads every section. */
const Calendar = lazy(() => import('./Calendar').then((m) => ({ default: m.Calendar })));
const DocumentLibrary = lazy(() => import('./DocumentLibrary').then((m) => ({ default: m.DocumentLibrary })));
const FormTemplates = lazy(() => import('./FormTemplates').then((m) => ({ default: m.FormTemplates })));
const WebPushSettings = lazy(() => import('./WebPushSettings').then((m) => ({ default: m.WebPushSettings })));
const AiSettings = lazy(() => import('./AiSettings').then((m) => ({ default: m.AiSettings })));
const VoiceSettings = lazy(() => import('./VoiceSettings').then((m) => ({ default: m.VoiceSettings })));
const WikiPagesSettings = lazy(() => import('./WikiPagesSettings').then((m) => ({ default: m.WikiPagesSettings })));
const ArchiveSettings = lazy(() => import('./ArchiveSettings').then((m) => ({ default: m.ArchiveSettings })));
const EntityKindsSettings = lazy(() => import('./EntityKindsSettings').then((m) => ({ default: m.EntityKindsSettings })));
const LinkTypesSettings = lazy(() => import('./LinkTypesSettings').then((m) => ({ default: m.LinkTypesSettings })));
const FileSourcesSettings = lazy(() => import('./FileSourcesSettings').then((m) => ({ default: m.FileSourcesSettings })));
const LegalHoldsSettings = lazy(() => import('./LegalHoldsSettings').then((m) => ({ default: m.LegalHoldsSettings })));
const DocumentSearchIndex = lazy(() => import('./DocumentSearchIndex').then((m) => ({ default: m.DocumentSearchIndex })));
const Notifications = lazy(() => import('./Notifications').then((m) => ({ default: m.Notifications })));
const CommentThreadsSettings = lazy(() => import('./CommentThreadsSettings').then((m) => ({ default: m.CommentThreadsSettings })));
const MessagingSettings = lazy(() => import('./MessagingSettings').then((m) => ({ default: m.MessagingSettings })));
const ChannelsSettings = lazy(() => import('./ChannelsSettings').then((m) => ({ default: m.ChannelsSettings })));
const ReactionsSettings = lazy(() => import('./ReactionsSettings').then((m) => ({ default: m.ReactionsSettings })));
const ConnectSearchSettings = lazy(() => import('./ConnectSearchSettings').then((m) => ({ default: m.ConnectSearchSettings })));
const ConnectPinsSettings = lazy(() => import('./ConnectPinsSettings').then((m) => ({ default: m.ConnectPinsSettings })));
const ConnectAdvancedSettings = lazy(() => import('./ConnectAdvancedSettings').then((m) => ({ default: m.ConnectAdvancedSettings })));
const ConnectChannelThreadsSettings = lazy(() => import('./ConnectChannelThreadsSettings').then((m) => ({ default: m.ConnectChannelThreadsSettings })));
const ConnectPresenceSettings = lazy(() => import('./ConnectPresenceSettings').then((m) => ({ default: m.ConnectPresenceSettings })));
const ConnectDraftsSettings = lazy(() => import('./ConnectDraftsSettings').then((m) => ({ default: m.ConnectDraftsSettings })));
const ConnectAskSettings = lazy(() => import('./ConnectAskSettings').then((m) => ({ default: m.ConnectAskSettings })));
const AskSettings = lazy(() => import('./AskSettings').then((m) => ({ default: m.AskSettings })));
const ConnectExternalSettings = lazy(() => import('./ConnectExternalSettings').then((m) => ({ default: m.ConnectExternalSettings })));
const ConnectLinkPreviewsSettings = lazy(() => import('./ConnectLinkPreviewsSettings').then((m) => ({ default: m.ConnectLinkPreviewsSettings })));
const MeetingsSettings = lazy(() => import('./MeetingsSettings').then((m) => ({ default: m.MeetingsSettings })));
const Retention = lazy(() => import('./Retention').then((m) => ({ default: m.Retention })));
const Dlp = lazy(() => import('./Rules').then((m) => ({ default: m.Dlp })));
const Freeze = lazy(() => import('./Rules').then((m) => ({ default: m.Freeze })));
const Idle = lazy(() => import('./Rules').then((m) => ({ default: m.Idle })));
const SlaRules = lazy(() => import('./SlaRules').then((m) => ({ default: m.SlaRules })));
const ScopeFlags = lazy(() => import('./ScopeFlags').then((m) => ({ default: m.ScopeFlags })));
const IssueTaskMap = lazy(() => import('./IssueTaskMap').then((m) => ({ default: m.IssueTaskMap })));
const WeightSets = lazy(() => import('./WeightSets').then((m) => ({ default: m.WeightSets })));
const StaffVisibility = lazy(() => import('./StaffVisibility').then((m) => ({ default: m.StaffVisibility })));
const TeamScopeMatch = lazy(() => import('./TeamScopeMatch').then((m) => ({ default: m.TeamScopeMatch })));
const DeriveRulesScreen = lazy(() => import('./DeriveRules').then((m) => ({ default: m.DeriveRulesScreen })));
const ReadyNotifyRulesScreen = lazy(() => import('./ReadyNotifyRules').then((m) => ({ default: m.ReadyNotifyRulesScreen })));
const GecolOrderWarnings = lazy(() => import('./GecolOrderWarnings').then((m) => ({ default: m.GecolOrderWarnings })));
const MailKinds = lazy(() => import('./MailKinds').then((m) => ({ default: m.MailKinds })));
const MailPolicy = lazy(() => import('./MailPolicy').then((m) => ({ default: m.MailPolicy })));
const MarketplaceApprovals = lazy(() => import('./MarketplaceApprovals').then((m) => ({ default: m.MarketplaceApprovals })));
const MailAccountSettings = lazy(() => import('./MailSettings').then((m) => ({ default: m.MailAccountSettings })));
const MailModuleSettings = lazy(() => import('./MailSettings').then((m) => ({ default: m.MailModuleSettings })));
const MailSharedSettings = lazy(() => import('./MailSettings').then((m) => ({ default: m.MailSharedSettings })));
const EmailChannelSettings = lazy(() => import('./EmailChannelSettings').then((m) => ({ default: m.EmailChannelSettings })));
const OutboundSettings = lazy(() => import('./OutboundSettings').then((m) => ({ default: m.OutboundSettings })));
const InboundSettings = lazy(() => import('./InboundSettings').then((m) => ({ default: m.InboundSettings })));
const AccessRequestTexts = lazy(() => import('@/components/AccessRequestTexts').then((m) => ({ default: m.AccessRequestTexts })));
import { useMe } from '@/api/hooks';
import { useSecurityPagesAccess } from '@/api/settings';
import { useMyProfile, useUpdateMyProfile } from '@/api/profile';
import { useChangedSections } from '@/api/settingsDefaults';
import { useToast } from '@/components/Toast';
import { NewBadge } from '@/components/NewBadge';
const ContractorRules = lazy(() => import('./ContractorRules').then((m) => ({ default: m.ContractorRules })));
const CompanyDocumentTypes = lazy(() => import('./CompanyDocumentTypes').then((m) => ({ default: m.CompanyDocumentTypes })));
const PartyTypeMap = lazy(() => import('./PartyTypeMap').then((m) => ({ default: m.PartyTypeMap })));
const CompanyOnboardingItems = lazy(() => import('./CompanyOnboardingItems').then((m) => ({ default: m.CompanyOnboardingItems })));
const ContractorPerfThresholds = lazy(() => import('./ContractorPerfThresholds').then((m) => ({ default: m.ContractorPerfThresholds })));
const MultiProjectSettings = lazy(() => import('./MultiProjectSettings').then((m) => ({ default: m.MultiProjectSettings })));
const RagThresholds = lazy(() => import('./RagThresholds').then((m) => ({ default: m.RagThresholds })));
const CompanyScoreSettings = lazy(() => import('./CompanyScoreSettings').then((m) => ({ default: m.CompanyScoreSettings })));
const RecycleBinScreen = lazy(() => import('./RecycleBin').then((m) => ({ default: m.RecycleBinScreen })));
const LinkHealthPanel = lazy(() => import('./LinkHealthPanel').then((m) => ({ default: m.LinkHealthPanel })));
const FinalCheckPanel = lazy(() => import('./FinalCheckPanel').then((m) => ({ default: m.FinalCheckPanel })));
const ExportSchedulesScreen = lazy(() => import('./ExportSchedules').then((m) => ({ default: m.ExportSchedulesScreen })));
const MatrixCoverageScreen = lazy(() => import('./MatrixCoverage').then((m) => ({ default: m.MatrixCoverageScreen })));
const ApprovalLimits = lazy(() => import('./ApprovalLimits').then((m) => ({ default: m.ApprovalLimits })));
const MatrixSimulateScreen = lazy(() => import('./MatrixSimulate').then((m) => ({ default: m.MatrixSimulateScreen })));
const ApprovalLevelsScreen = lazy(() => import('./ApprovalLevels').then((m) => ({ default: m.ApprovalLevelsScreen })));
const AdvancedOpsScreen = lazy(() => import('./AdvancedOps').then((m) => ({ default: m.AdvancedOpsScreen })));
const GecolHlcCounts = lazy(() => import('./GecolHlcCounts').then((m) => ({ default: m.GecolHlcCounts })));
const Lists = lazy(() => import('./Lists').then((m) => ({ default: m.Lists })));
const RegisterColumns = lazy(() => import('./RegisterColumns').then((m) => ({ default: m.RegisterColumns })));
const CustomRegisters = lazy(() => import('./CustomRegisters').then((m) => ({ default: m.CustomRegisters })));
const IntakeForms = lazy(() => import('./IntakeForms').then((m) => ({ default: m.IntakeForms })));
const HistoricalWaiver = lazy(() => import('./HistoricalWaiver').then((m) => ({ default: m.HistoricalWaiver })));
const SequenceSettings = lazy(() => import('./SequenceSettings').then((m) => ({ default: m.SequenceSettings })));
const DataReset = lazy(() => import('./DataReset').then((m) => ({ default: m.DataReset })));
const SystemHealth = lazy(() => import('./SystemHealth').then((m) => ({ default: m.SystemHealth })));
const SettingsCoverage = lazy(() => import('./SettingsCoverage').then((m) => ({ default: m.SettingsCoverage })));
const ClientErrorSettings = lazy(() => import('./ClientErrorSettings').then((m) => ({ default: m.ClientErrorSettings })));
const ApiPerfSettings = lazy(() => import('./ApiPerfSettings').then((m) => ({ default: m.ApiPerfSettings })));
const TrainingModeSettings = lazy(() => import('./TrainingMode').then((m) => ({ default: m.TrainingModeSettings })));
const AccessExplanationSettings = lazy(() => import('./AccessExplanation').then((m) => ({ default: m.AccessExplanationSettings })));
const AccessReviewSettings = lazy(() => import('./AccessReview').then((m) => ({ default: m.AccessReviewSettings })));
const ViewLogSettingsPage = lazy(() => import('./ViewLog').then((m) => ({ default: m.ViewLogSettingsPage })));
const ConfigChanges = lazy(() => import('./ConfigChanges').then((m) => ({ default: m.ConfigChanges })));
const StructureByTemplate = lazy(() => import('./StructureByTemplate').then((m) => ({ default: m.StructureByTemplate })));
const Imports = lazy(() => import('./Imports').then((m) => ({ default: m.Imports })));
const TemplateNoticeCard = lazy(() => import('./Imports').then((m) => ({ default: m.TemplateNoticeCard })));
const DuplicateRowsCard = lazy(() => import('./DuplicateRows').then((m) => ({ default: m.DuplicateRowsCard })));
const HeaderAliases = lazy(() => import('./HeaderAliases').then((m) => ({ default: m.HeaderAliases })));
const SiteMerge = lazy(() => import('./SiteMerge').then((m) => ({ default: m.SiteMerge })));
const ContractorMerge = lazy(() => import('./ContractorMerge').then((m) => ({ default: m.ContractorMerge })));
const KanbanWip = lazy(() => import('./KanbanWip').then((m) => ({ default: m.KanbanWip })));
const NumberSequences = lazy(() => import('./NumberSequences').then((m) => ({ default: m.NumberSequences })));
const Studio = lazy(() => import('./studio/Studio').then((m) => ({ default: m.Studio })));
const SiteMasterColumns = lazy(() => import('./SiteMasterColumns').then((m) => ({ default: m.SiteMasterColumns })));
const DashboardSettings = lazy(() => import('./DashboardSettings').then((m) => ({ default: m.DashboardSettings })));
const GoalsSettings = lazy(() => import('./GoalsSettings').then((m) => ({ default: m.GoalsSettings })));
const PmoAdvancedSettings = lazy(() => import('./PmoAdvancedSettings').then((m) => ({ default: m.PmoAdvancedSettings })));
const PmoExportSettings = lazy(() => import('./PmoExportSettings').then((m) => ({ default: m.PmoExportSettings })));
const PmoReportsSettings = lazy(() => import('./PmoReportsSettings').then((m) => ({ default: m.PmoReportsSettings })));
const PmoSettings = lazy(() => import('./PmoSettings').then((m) => ({ default: m.PmoSettings })));
const Identity = lazy(() => import('./Identity').then((m) => ({ default: m.Identity })));
const ClientBrandingSettings = lazy(() => import('./ClientSetup').then((m) => ({ default: m.ClientBrandingSettings })));
const ClientFooterSettings = lazy(() => import('./ClientSetup').then((m) => ({ default: m.ClientFooterSettings })));
const ClientTrialSettings = lazy(() => import('./ClientSetup').then((m) => ({ default: m.ClientTrialSettings })));
const SecurityLocks = lazy(() => import('./SecurityLocks').then((m) => ({ default: m.SecurityLocks })));
const SecurityPages = lazy(() => import('./SecurityPages').then((m) => ({ default: m.SecurityPages })));
const EmailInSettingsPage = lazy(() => import('./EmailIn').then((m) => ({ default: m.EmailInSettingsPage })));
const WarehouseLots = lazy(() => import('./WarehouseLots').then((m) => ({ default: m.WarehouseLots })));
const FileLimitsSettings = lazy(() => import('./FileLimitsSettings').then((m) => ({ default: m.FileLimitsSettings })));
const ScopedSettings = lazy(() => import('./ScopedSettings').then((m) => ({ default: m.ScopedSettings })));
const PmoType = lazy(() => import('./PmoType').then((m) => ({ default: m.PmoType })));
const MeetingCarrySettings = lazy(() => import('./MeetingCarrySettings').then((m) => ({ default: m.MeetingCarrySettings })));
const SystemValues = lazy(() => import('./SystemValues').then((m) => ({ default: m.SystemValues })));
const PmoPathSettings = lazy(() => import('./PmoPathSettings').then((m) => ({ default: m.PmoPathSettings })));
const RolloutPlanSettings = lazy(() => import('./RolloutPlanSettings').then((m) => ({ default: m.RolloutPlanSettings })));
const PmoBaselineSettings = lazy(() => import('./PmoBaselineSettings').then((m) => ({ default: m.PmoBaselineSettings })));
const PmoRiskSettings = lazy(() => import('./PmoRiskSettings').then((m) => ({ default: m.PmoRiskSettings })));
const EnginesSettings = lazy(() => import('./EnginesSettings').then((m) => ({ default: m.EnginesSettings })));
const SalesReadinessSettings = lazy(() => import('./SalesReadinessSettings').then((m) => ({ default: m.SalesReadinessSettings })));
const PmoFeaturesSettings = lazy(() => import('./PmoFeaturesSettings').then((m) => ({ default: m.PmoFeaturesSettings })));
const OpsLimits = lazy(() => import('./OpsLimits').then((m) => ({ default: m.OpsLimits })));
const SchedulesSettings = lazy(() => import('./SchedulesSettings').then((m) => ({ default: m.SchedulesSettings })));
const SupportAccess = lazy(() => import('./SupportAccess').then((m) => ({ default: m.SupportAccess })));
const GuestAccess = lazy(() => import('./GuestAccess').then((m) => ({ default: m.GuestAccess })));
const NewDeviceCode = lazy(() => import('./NewDeviceCode').then((m) => ({ default: m.NewDeviceCode })));
const SigninBlockSettings = lazy(() => import('./SigninBlock').then((m) => ({ default: m.SigninBlockSettings })));
const ApiTokens = lazy(() => import('./ApiTokens').then((m) => ({ default: m.ApiTokens })));
const ExternalIntegrations = lazy(() => import('./ExternalIntegrations').then((m) => ({ default: m.ExternalIntegrations })));
const Passkeys = lazy(() => import('./Passkeys').then((m) => ({ default: m.Passkeys })));
const DisplaySettings = lazy(() => import('./DisplaySettings').then((m) => ({ default: m.DisplaySettings })));
const PmSchedulesSettings = lazy(() => import('./PmSchedulesSettings').then((m) => ({ default: m.PmSchedulesSettings })));
const DailyPlanSettings = lazy(() => import('./DailyPlanSettings').then((m) => ({ default: m.DailyPlanSettings })));
const KnowledgeBaseSettings = lazy(() => import('./KnowledgeBaseSettings').then((m) => ({ default: m.KnowledgeBaseSettings })));
const MotionSettings = lazy(() => import('./MotionSettings').then((m) => ({ default: m.MotionSettings })));
const AlertRules = lazy(() => import('./AlertRules').then((m) => ({ default: m.AlertRules })));
const WarrantyDefaultMonths = lazy(() => import('./WarrantyDefaultMonths').then((m) => ({ default: m.WarrantyDefaultMonths })));
import { DraftRegion } from '@/components/DraftRegion';
const WeatherSettings = lazy(() => import('./WeatherSettings').then((m) => ({ default: m.WeatherSettings })));
const LinkTriggers = lazy(() => import('./LinkTriggers').then((m) => ({ default: m.LinkTriggers })));
const AutomationCentre = lazy(() => import('./AutomationCentre').then((m) => ({ default: m.AutomationCentre })));
const Orchestration = lazy(() => import('./Orchestration').then((m) => ({ default: m.Orchestration })));
const AutomationFlows = lazy(() => import('./AutomationFlows').then((m) => ({ default: m.AutomationFlows })));
const AlertSettingsPanel = lazy(() => import('./AlertSettings').then((m) => ({ default: m.AlertSettingsPanel })));
import { PEOPLE_TABS, peopleTabAllowed } from '@/lib/peopleTabs';
const TemplateMappingPanel = lazy(() => import('../TemplateMapping').then((m) => ({ default: m.TemplateMappingPanel })));
const LoginPageSettings = lazy(() => import('./LoginPage').then((m) => ({ default: m.LoginPageSettings })));
const CapacitySettings = lazy(() => import('./CapacitySettings').then((m) => ({ default: m.CapacitySettings })));
const PmoDemandSettings = lazy(() => import('./PmoDemandSettings').then((m) => ({ default: m.PmoDemandSettings })));
const MediaSettingsScreen = lazy(() => import('./MediaSettings').then((m) => ({ default: m.MediaSettingsScreen })));
const MediaGeoSettingsCard = lazy(() => import('./MediaGeoSettings').then((m) => ({ default: m.MediaGeoSettingsCard })));
const PhotoProofSettingsCard = lazy(() => import('./PhotoProofSettings').then((m) => ({ default: m.PhotoProofSettingsCard })));
const PhotoRulesSettingsCard = lazy(() => import('./PhotoRulesSettings').then((m) => ({ default: m.PhotoRulesSettingsCard })));
const DataQualityScreen = lazy(() => import('./DataQuality').then((m) => ({ default: m.DataQualityScreen })));
const DataHubSettings = lazy(() => import('./DataHubSettings').then((m) => ({ default: m.DataHubSettings })));
const ConnectMobileSettings = lazy(() => import('./ConnectMobileSettings').then((m) => ({ default: m.ConnectMobileSettings })));
const FieldPwaSettings = lazy(() => import('./FieldPwaSettings').then((m) => ({ default: m.FieldPwaSettings })));
const AttendanceSettings = lazy(() => import('./AttendanceSettings').then((m) => ({ default: m.AttendanceSettings })));
const TimeTrackingSettings = lazy(() => import('./TimeTrackingSettings').then((m) => ({ default: m.TimeTrackingSettings })));
const FieldFormsSettings = lazy(() => import('./FieldFormsSettings').then((m) => ({ default: m.FieldFormsSettings })));
const MapSettings = lazy(() => import('./MapSettings').then((m) => ({ default: m.MapSettings })));
const FinanceBudgets = lazy(() => import('./FinanceBudgets').then((m) => ({ default: m.FinanceBudgets })));
const PmoFinanceSettings = lazy(() => import('./PmoFinanceSettings').then((m) => ({ default: m.PmoFinanceSettings })));
const StartChecklist = lazy(() => import('./StartChecklist').then((m) => ({ default: m.StartChecklist })));
const FinanceHubSettings = lazy(() => import('./FinanceHubSettings').then((m) => ({ default: m.FinanceHubSettings })));
const ContractLifecycleSettings = lazy(() => import('./ContractLifecycleSettings').then((m) => ({ default: m.ContractLifecycleSettings })));
const PmoIntegrationSettings = lazy(() => import('./PmoIntegrationSettings').then((m) => ({ default: m.PmoIntegrationSettings })));
const InterfaceSettings = lazy(() => import('./InterfaceSettings').then((m) => ({ default: m.InterfaceSettings })));
const ExpiryRadar = lazy(() => import('./ExpiryRadar').then((m) => ({ default: m.ExpiryRadar })));
const AlertsOverview = lazy(() => import('./AlertsOverview').then((m) => ({ default: m.AlertsOverview })));
const DashNumberFormatSettings = lazy(() => import('./DashNumberFormatSettings').then((m) => ({ default: m.DashNumberFormatSettings })));
const DashEmptyStateSettings = lazy(() => import('./DashEmptyStateSettings').then((m) => ({ default: m.DashEmptyStateSettings })));
const DashDefaultFilterSettings = lazy(() => import('./DashDefaultFilterSettings').then((m) => ({ default: m.DashDefaultFilterSettings })));
const DashCompareAllSettings = lazy(() => import('./DashCompareAllSettings').then((m) => ({ default: m.DashCompareAllSettings })));
const DashKeyboardSettings = lazy(() => import('./DashKeyboardSettings').then((m) => ({ default: m.DashKeyboardSettings })));
const DashPrintSettings = lazy(() => import('./DashPrintSettings').then((m) => ({ default: m.DashPrintSettings })));
const AcceptanceSettings = lazy(() => import('./AcceptanceSettings').then((m) => ({ default: m.AcceptanceSettings })));
const DashboardScreenSettings = lazy(() => import('./DashboardScreenSettings').then((m) => ({ default: m.DashboardScreenSettings })));
const RowQuickSettings = lazy(() => import('./RowQuickSettings').then((m) => ({ default: m.RowQuickSettings })));
const OpenRecordSettings = lazy(() => import('./OpenRecordSettings').then((m) => ({ default: m.OpenRecordSettings })));
const BiFeed = lazy(() => import('./BiFeed').then((m) => ({ default: m.BiFeed })));
const MaskedFields = lazy(() => import('./MaskedFields').then((m) => ({ default: m.MaskedFields })));
import { ChangePreviewSwitch } from '@/components/ChangePreview';
import { SettingsSearch, WhereUsed } from './SettingsSearch';
const SettingsBundle = lazy(() => import('./SettingsBundle').then((m) => ({ default: m.SettingsBundle })));
const ApprovalEngineSettings = lazy(() => import('./ApprovalEngineSettings').then((m) => ({ default: m.ApprovalEngineSettings })));
const ClientSetupMigrationImport = lazy(() => import('./ClientSetupMigrationImport').then((m) => ({ default: m.ClientSetupMigrationImport })));
const ClientSetupChecklist = lazy(() => import('./ClientSetupChecklist').then((m) => ({ default: m.ClientSetupChecklist })));
import { SettingsSidebar } from './SettingsSidebar';
import { SettingsHome } from './SettingsHome';
import { SettingsGroupPage } from './SettingsGroupPage';
import { SETTINGS_TABS, type SettingsTab } from './settingsTabs';

export { SETTINGS_TABS } from './settingsTabs';
import { SettingsSaveBar } from './SettingsSaveBar';
import { SettingsUnsavedBanner } from './SettingsSaveBar';
import { createRecorder } from '@/lib/controlChanges';
import { useDirtyKey } from '@/lib/unsavedGuard';
import { useSettingsStars } from '@/lib/settingsStars';
import { useProductNameText } from '@/lib/useProductName';
const MasterOrderStatusCard = lazy(() => import('./RegistryKeyCards').then((m) => ({ default: m.MasterOrderStatusCard })));
const NotifyAdminsCooldownCard = lazy(() => import('./RegistryKeyCards').then((m) => ({ default: m.NotifyAdminsCooldownCard })));
const RequireMfaCard = lazy(() => import('./RegistryKeyCards').then((m) => ({ default: m.RequireMfaCard })));
const SettingsRegistryScreen = lazy(() => import('./SettingsRegistry').then((m) => ({ default: m.SettingsRegistryScreen })));
const ExternalServicesSettings = lazy(() => import('./ExternalServicesSettings').then((m) => ({ default: m.ExternalServicesSettings })));
const SettingsHealth = lazy(() => import('./SettingsHealth').then((m) => ({ default: m.SettingsHealth })));
const ReportLibrarySettings = lazy(() => import('./ReportLibrarySettings').then((m) => ({ default: m.ReportLibrarySettings })));
const ReportCatalogueSettings = lazy(() => import('./ReportCatalogueSettings').then((m) => ({ default: m.ReportCatalogueSettings })));
import { SystemFooter } from '@/components/SystemFooter';
const PmoBenefitsSettings = lazy(() => import('./PmoBenefitsSettings').then((m) => ({ default: m.PmoBenefitsSettings })));
const PmoWbsSettings = lazy(() => import('./PmoWbsSettings').then((m) => ({ default: m.PmoWbsSettings })));
const PmoAllocationSettings = lazy(() => import('./PmoAllocationSettings').then((m) => ({ default: m.PmoAllocationSettings })));
const PmoMetricsSettings = lazy(() => import('./PmoMetricsSettings').then((m) => ({ default: m.PmoMetricsSettings })));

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
function useSecurityVisible(): boolean {
  const acc = useSecurityPagesAccess();
  return acc.data?.may_view !== false;
}

/** N-050: a security settings page for a role that may not see it. The API answers 403 the same way; this is the UI half of the same rule. */
function RequireSecurity({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const visible = useSecurityVisible();
  if (!visible) return <p className="card p-4 text-mute" data-testid="security-blocked">{t('settings.security_blocked')}</p>;
  return <>{children}</>;
}

/** Basic or Advanced Settings (N-051): a personal choice (ui_prefs.settings_mode). Basic hides the tabs marked `advanced`; the link shows them again. */
function useSettingsMode() {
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
  // Client identity (Settings > Identity, ui.product_name) captions the shell; the value itself is never changed here.
  const productName = useProductNameText();
  const secVisible = useSecurityVisible();
  const { mode, set, busy } = useSettingsMode();
  const me = useMe(true);
  const { pathname } = useLocation();
  const { tabs: changedTabs } = useChangedSections();
  const tabs = (mode === 'basic' ? SETTINGS_TABS.filter((x) => !x.advanced) : SETTINGS_TABS).filter((tab) => tab.key !== 'security' || secVisible);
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
      if (el && (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName))) return;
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
        <aside className="primer-settings-aside w-full shrink-0 space-y-3 self-start p-3 md:sticky md:top-4 md:w-60" data-testid="settings-aside">
          {!onHome && <SettingsSearch />}
          <SettingsSidebar tabs={tabs} countOf={countOf} changedTabs={changedTabs} />
          <button type="button" className="btn px-2 py-1 text-xs" data-testid="settings-mode-toggle" data-mode={mode} disabled={busy} aria-pressed={mode === 'advanced'} onClick={() => set(mode === 'basic' ? 'advanced' : 'basic')}>
            {t(mode === 'basic' ? 'settings.mode_show_advanced' : 'settings.mode_hide_advanced')}
          </button>
        </aside>
        <div className="primer-settings-panel min-w-0 flex-1 space-y-3 p-4" ref={body} data-sui-bar={!onSecurity ? '' : undefined}>
          {!onSecurity && <SettingsUnsavedBanner />}
          <Fragment key={epoch}><Suspense fallback={<ScreenSkeleton />}><Outlet /></Suspense></Fragment>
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
    <button type="button" className="btn mb-3 px-2 py-1 text-xs" aria-pressed={on} data-testid="settings-star" onClick={() => toggle(id)}>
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
  const def = SETTINGS_TABS.find((x) => x.key === tab);
  const sections = (def?.sections ?? []).filter((s) => !s.adminOnly || me.data?.is_system_admin);
  const section = useLocation().pathname.split('/')[4] ?? '';
  if (tab === 'security' && !secVisible) return <p className="card p-4 text-mute" data-testid="security-blocked">{t('settings.security_blocked')}</p>;
  return (
    // The Security tab keeps its own controls exactly as they are: the redesign (switch look, banners, countdown) does not touch security settings.
    <div data-sui-skip={tab === 'security' ? '' : undefined} data-testid={`settings-frame-${tab}`}>
      <nav className="mb-3 flex gap-1 overflow-x-auto border-b border-line" aria-label={t(`settings.tab_${tab}`)} data-testid={`settings-tabs-${tab}`}>
        {sections.map((s) => <NavLink key={s.key} to={`/admin/settings/${tab}/${s.key}`} data-testid={`settings-section-${tab}-${s.key}`} className="sui-tab-link">{t(`settings.section_${tab}_${s.key}`)}{changedSections.has(`${tab}/${s.key}`) && <span aria-label={t('settings.changed')} title={t('settings.changed')} data-testid={`settings-section-changed-${tab}-${s.key}`} className="ms-1 inline-block h-2 w-2 rounded-full bg-accent" />}{tab === 'screens' && s.key === 'interface' && <NewBadge feature="interface-settings" />}</NavLink>)}
      </nav>
      {section && <StarSection id={`${tab}/${section}`} />}
      <WhereUsed id={`${tab}/${section}`} />
      {/* R3-6: a draft of what is typed on a Settings page, except the security tab (nothing of it is kept in the browser) */}
      {tab === 'security' ? <Outlet /> : <DraftRegion id={`settings.${tab}.${section}`} scope="settings"><Outlet /></DraftRegion>}
      <div className="mt-8"><SystemFooter surface="settings" /></div>
    </div>
  );
}

/** Keeps the search and hash of an old URL, so `register-columns?register=gecol` still opens that register. */
function LegacyRedirect({ to }: { to: string }) {
  const { search, hash } = useLocation();
  return <Navigate to={{ pathname: `/admin/settings/${to}`, search, hash }} replace />;
}

/** The first page of Settings (review item 11): every tab with its sections, so nobody has to guess where a setting lives. System-admin-only sections are hidden from others. */
function SettingsIndex() {
  const { t } = useTranslation();
  const me = useMe(true);
  const secVisible = useSecurityVisible();
  const { mode } = useSettingsMode();
  const { sections: changedSections } = useChangedSections();
  return (
    <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3" data-testid="settings-index">
      {(mode === 'basic' ? SETTINGS_TABS.filter((x) => !x.advanced) : SETTINGS_TABS).filter((tab) => tab.key !== 'security' || secVisible).map((tab) => {
        const sections = tab.sections.filter((s) => !s.adminOnly || me.data?.is_system_admin);
        return (
          <div key={tab.key} className="card space-y-2 p-4" data-testid={`settings-index-${tab.key}`}>
            <h2 className="font-bold"><NavLink to={`/admin/settings/${tab.key}`} className="hover:underline">{t(`settings.tab_${tab.key}`)}</NavLink></h2>
            <p className="text-xs text-mute">{t(`settings.index_${tab.key}`)}</p>
            {sections.length > 0 && (
              <ul className="flex flex-wrap gap-1">
                {sections.map((s) => <li key={s.key}><NavLink to={`/admin/settings/${tab.key}/${s.key}`} data-testid={`settings-index-${tab.key}-${s.key}`} className="btn px-2 py-1 text-xs">{t(`settings.section_${tab.key}_${s.key}`)}{changedSections.has(`${tab.key}/${s.key}`) && <span aria-label={t('settings.changed')} title={t('settings.changed')} data-testid={`settings-index-changed-${tab.key}-${s.key}`} className="ms-1 inline-block h-2 w-2 rounded-full bg-accent" />}</NavLink></li>)}
              </ul>
            )}
          </div>
        );
      })}
    </section>
  );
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
        <Route index element={<SettingsHome />} />
        <Route path="all" element={<SettingsIndex />} />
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
        <Route path="identity" element={<><WhereUsed id="identity" /><Identity /></>} />
        <Route path="client-setup" element={<TabFrame tab="client-setup" />}>
          <Route index element={<Navigate to="branding" replace />} />
          <Route path="branding" element={<ClientBrandingSettings />} />
          <Route path="trial" element={<ClientTrialSettings />} />
          <Route path="footer" element={<ClientFooterSettings />} />
          <Route path="import" element={<ClientSetupMigrationImport />} />
          <Route path="checklist" element={<ClientSetupChecklist />} />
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
          <Route path="policy" element={<><Notifications /><NotifyAdminsCooldownCard /></>} />
          <Route path="threads" element={<CommentThreadsSettings />} />
          <Route path="mail" element={<><MailPolicy /><MailKinds /><EmailChannelSettings /></>} />
          <Route path="expiry" element={<ExpiryRadar />} />
          <Route path="automation" element={<AutomationCentre />} />
          <Route path="automation-flows" element={<AutomationFlows />} />
          <Route path="orchestration" element={<Orchestration />} />
          <Route path="outbound" element={<OutboundSettings />} />
          <Route path="inbound" element={<InboundSettings />} />
          <Route path="access-requests" element={<AccessRequestTexts />} />
          <Route path="rules" element={<AlertRules />} />
          <Route path="triggers" element={<LinkTriggers />} />
          <Route path="push" element={<WebPushSettings />} />
          <Route path="approval-engine" element={<ApprovalEngineSettings />} />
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
          <Route path="custom" element={<CustomRegisters />} />
          <Route path="intake" element={<IntakeForms />} />
          <Route path="lists" element={<Lists />} />
          <Route path="warehouse-lots" element={<WarehouseLots />} />
          <Route path="link-health" element={<LinkHealthPanel />} />
          <Route path="final-check" element={<FinalCheckPanel />} />
          <Route path="recycle" element={<RecycleBinScreen />} />
          <Route path="contractors" element={<><ContractorRules /><PartyTypeMap /><CompanyDocumentTypes /><CompanyOnboardingItems /><ContractorPerfThresholds /><CompanyScoreSettings /><WarrantyDefaultMonths /></>} />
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
          <Route path="imports" element={<><Imports /><TemplateNoticeCard /><DuplicateRowsCard /><SiteMerge /><ContractorMerge /><HeaderAliases /><MasterOrderStatusCard /></>} />
          <Route path="mapping" element={<TemplateMappingPanel />} />
          <Route path="historical" element={<HistoricalWaiver />} />
          <Route path="counts" element={<GecolHlcCounts />} />
          <Route path="export" element={<ExportSchedulesScreen />} />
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
          <Route path="retention" element={<RequireSecurity><Retention /></RequireSecurity>} />
          <Route path="dlp" element={<RequireSecurity><Dlp /></RequireSecurity>} />
          <Route path="locks" element={<RequireSecurity><SecurityLocks /></RequireSecurity>} />
          <Route path="limits" element={<RequireSecurity><OpsLimits /></RequireSecurity>} />
          <Route path="alerts" element={<RequireSecurity><AlertSettingsPanel /></RequireSecurity>} />
          <Route path="support" element={<RequireSecurity><SupportAccess /></RequireSecurity>} />
          <Route path="newdevice" element={<RequireSecurity><NewDeviceCode /></RequireSecurity>} />
          <Route path="passkeys" element={<RequireSecurity><><Passkeys /><RequireMfaCard /></></RequireSecurity>} />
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
          <Route path="passkeys" element={<><Passkeys /><RequireMfaCard /></>} />
          <Route path="signinblock" element={<SigninBlockSettings />} />
          <Route path="explain" element={<AccessExplanationSettings />} />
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
