import type { components } from './schema';

type S = components['schemas'];
export type Problem = S['Problem'];
export type Session = S['Session'];
export type PendingSignIn = S['PendingSignIn'];
export type TwoFactorEnrolment = S['TwoFactorEnrolment'];
export type TwoFactorEnrolled = S['TwoFactorEnrolled'];
export type RecoveryCodes = S['RecoveryCodes'];
export type TwoFactorLabel = S['TwoFactorLabel'];
export type TwoFactorState = S['TwoFactorState'];
export type Me = S['Me'];
export type UserRef = S['UserRef'];
export type TaskSummary = S['TaskSummary'];
export type TaskDetail = S['TaskDetail'];
export type TaskRegisterField = S['TaskRegisterField'];
export type ApprovalItem = S['ApprovalItem'];
export type BulkResult = S['BulkResult'];
export type StaffCard = S['StaffCard'];
export type NotificationIntelligenceState = S['NotificationIntelligenceState'];
export type Notification = S['Notification'];
export type Follow = S['Follow'];
export type TaskTimeInState = S['TaskTimeInState'];
export type TimeInStateReport = S['TimeInStateReport'];
export type StateDurationsReport = S['StateDurationsReport'];
export type Workload = S['Workload'];
export type BlockedBy = S['BlockedBy'];
export type StatusUpdate = S['StatusUpdate'];
export type StatusUpdateInput = S['StatusUpdateInput'];
export type StatusHealth = S['StatusHealth'];
export type SiteWeeklyStatusDraft = S['SiteWeeklyStatusDraft'];
export type RegionHealthBoard = S['RegionHealthBoard'];
export type TransitionResult = S['TransitionResult'];
export type Page<T> = { items: T[]; page: S['PageInfo'] };
/** W8 (0.15.64): the counts of a site-data list (every row the caller may see, the rows matching the filters) and the result of a pasted list of Site IDs. */
type ListCounts = S['ListCounts'];
type PastedSearchResult = S['PastedSearch'];
export type CountedPage<T> = Page<T> & { counts?: ListCounts; search?: PastedSearchResult };
export type Region = S['Region'];
export type SiteListItem = S['SiteListItem'];
export type SiteDetail = S['SiteDetail'];
export type SiteImportStatus = S['SiteImportStatus'];
export type SiteWorkflowLocksResult = S['SiteWorkflowLocksResult'];
export type SiteDataGap = S['SiteDataGap'];
export type SiteDraft = S['SiteDraft'];
export type SiteDraftInput = S['SiteDraftInput'];
export type PipelineNode = S['PipelineNode'];
export type DocumentSlot = S['DocumentSlot'];
export type DocumentFile = S['DocumentFile'];
export type WorkflowStep = S['WorkflowStep'];
export type RegisterRecordStep = S['RegisterRecordStep'];
export type Comment = S['Comment'];
export type CommentThreadSettings = S['CommentThreadSettings'];
export type Matrix = S['Matrix'];
export type MatrixCell = S['MatrixCell'];
export type MatrixCoverage = S['MatrixCoverage'];
export type MatrixSimulation = S['MatrixSimulation'];
export type MatrixPatch = S['MatrixPatch'];
export type MatrixAssignee = S['MatrixAssignee'];
export type Role = S['Role'];
export type Group = S['Group'];
export type UserPickerItem = S['UserPickerItem'];
export type TaskEntryPatch = S['TaskEntryPatch'];
export type Stream = S['Stream'];
export type ViewRef = S['ViewRef'];
export type View = S['View'];
export type StreamStatus = S['StreamStatus'];
/** `GET /sites/{id}/tasks`: `streams` are the streams of the site's workflow version; each stage carries its `stream_code`. */
export type SiteTasks = { workflow_version: number; streams?: Stream[]; views?: View[]; stages: { code: string; stream_code?: string | null; name_en: string; name_ar?: string | null; tasks: TaskSummary[] }[] };
export type BallInCourt = S['BallInCourt'];
export type User = S['User'];
export type UserDetail = S['UserDetail'];
export type Assignment = S['Assignment'];
export type AssignmentPatch = S['AssignmentPatch'];
export type BulkAssignRequest = S['BulkAssignRequest'];
export type GroupDetail = S['GroupDetail'];
export type Delegation = S['Delegation'];
export type DelegationInput = S['DelegationInput'];
export type DelegableRight = S['DelegableRight'];
export type MfaExemption = S['MfaExemption'];
export type Absence = S['Absence'];
export type AbsenceInput = S['AbsenceInput'];
export type ReassignRequest = S['ReassignRequest'];
export type ReassignmentAlert = S['ReassignmentAlert'];
export type ExportPart = S['ExportPart'];
export type ExportPartKey = S['ExportPartKey'];
export type MasterExport = S['MasterExport'];
export type MasterExportRequest = S['MasterExportRequest'];
export type PermissionProfile = S['PermissionProfile'];

export type ActOnBehalfRequest = S['ActOnBehalfRequest'];
export type DeletedUser = S['DeletedUser'];
export type PurgedUser = S['PurgedUser'];
export type UserAccountStatus = S['UserAccountStatus'];
export type Holiday = S['Holiday'];
export type HolidayInput = S['HolidayInput'];
export type HolidayPatch = S['HolidayPatch'];
export type HolidayChangeResult = S['HolidayChangeResult'];
export type HolidaySummary = S['HolidaySummary'];
export type CalendarConfirmation = S['CalendarConfirmation'];
export type MailNotificationKinds = S['MailNotificationKinds'];
export type ImportsSettings = S['ImportsSettings'];
export type TemplateChangeNotice = S['TemplateChangeNotice'];
export type NavLayoutSetting = S['NavLayoutSetting'];
export type SecurityLocks = S['SecurityLocks'];
export type SecurityPagesAccess = S['SecurityPagesAccess'];
export type SecurityRoleAccess = S['SecurityRoleAccess'];
export type OpsLimits = S['OpsLimits'];
export type TrainingMode = S['TrainingMode'];
export type AccessExplanation = S['AccessExplanation'];
export type AccessReview = S['AccessReview'];
export type ViewLogSettings = S['ViewLogSettings'];
export type ViewLog = S['ViewLog'];
export type OpsLimitItem = S['OpsLimitItem'];
export type DownloadLocks = S['DownloadLocks'];
export type SupportAccessSetting = S['SupportAccessSetting'];
export type GuestAccessSetting = S['GuestAccessSetting'];
export type Guest = S['Guest'];
export type NewDeviceCodeSetting = S['NewDeviceCodeSetting'];
export type PasskeySetting = S['PasskeySetting'];
export type PasskeyItem = S['PasskeyItem'];
export type MyPasskeys = S['MyPasskeys'];
export type UiIdentity = S['UiIdentity'];
export type UiAsset = S['UiAsset'];
export type UiPublicIdentity = S['UiPublicIdentity'];
export type DashboardFinanceReaders = S['DashboardFinanceReaders'];
export type UiBrand = S['UiBrand'];
export type FieldForms = S['FieldForms'];
export type FieldFormKind = S['FieldFormKind'];
export type FieldFormField = S['FieldFormField'];
export type FieldFormSubmission = S['FieldFormSubmission'];
export type FieldFormQcState = S['FieldFormQcState'];
export type FieldFormQcPoint = FieldFormQcState['points'][number];
export type FieldFormQcDecision = S['FieldFormQcDecision'];
export type CapacityPlanSettings = S['CapacityPlanSettings'];
export type CapacityPlan = S['CapacityPlan'];
/** PMO-04 (0.15.9669, migration 9669): dated resource allocation, request-and-commit, conflicts and simulation. */
export type PmoWorkforceState = S['PmoWorkforceState'];
export type PmoAllocation = S['PmoAllocation'];
export type PmoAllocationSettings = S['PmoAllocationSettings'];
export type PmoAllocationList = S['PmoAllocationList'];
export type PmoAllocationConflicts = S['PmoAllocationConflicts'];
export type PmoAllocationSkills = S['PmoAllocationSkills'];
export type PmoAllocationSimulationList = S['PmoAllocationSimulationList'];
export type PmoAllocationSimulationResult = S['PmoAllocationSimulationResult'];
export type PmoAllocationReallocationPreview = S['PmoAllocationReallocationPreview'];
export type CapacityCell = S['CapacityCell'];
export type LoginPage = S['LoginPage'];
export type LoginPagePublic = S['LoginPagePublic'];
export type SigninBlock = S['SigninBlock'];
export type SigninBlockPublic = S['SigninBlockPublic'];
/**
 * SSO (migration 9632): hand-written until the contract gains the SSO schemas (openapi.yaml +
 * `gen:api` follow-up). Secrets are write-only and never appear here. The read shape and the
 * write shape share one common field set; each adds only its own fields.
 */
interface SsoSettingsCommon {
  enabled: boolean;
  tenant_id: string;
  oidc_enabled: boolean;
  saml_enabled: boolean;
  jit_provision: boolean;
  allowed_domains: string[];
  oidc_client_id: string;
  oidc_scopes: string;
  saml_entity_id: string;
  saml_idp_sso_url: string;
  saml_idp_entity_id: string;
  saml_nameid_format: string;
  saml_idp_metadata_url: string;
  saml_acs_url: string;
  saml_require_signed_assertions: boolean;
  saml_clock_skew_seconds: number;
  saml_email_attribute: string;
  saml_display_name_attribute: string;
  saml_groups_attribute: string;
  saml_group_sync_enabled: boolean;
  saml_group_mapping: Array<{ idp_group: string; local_group: string }>;
  oidc_group_sync_enabled: boolean;
  oidc_group_mapping: Array<{ idp_group: string; local_group: string }>;
  oidc_client_secret_expires_at: string;
  saml_idp_slo_url: string;
  saml_jit_enabled: boolean;
  saml_jit_require_allowed_domain: boolean;
  saml_button_text_en: string;
  saml_button_text_ar: string;
  ldap_enabled: boolean;
  ldap_url: string;
  ldap_start_tls: boolean;
  ldap_bind_dn: string;
  ldap_base_dn: string;
  ldap_user_filter: string;
  ldap_username_attribute: string;
  ldap_email_attribute: string;
  ldap_display_name_attribute: string;
  ldap_group_base_dn: string;
  ldap_group_filter: string;
  ldap_timeout_ms: number;
  ldap_tls_reject_unauthorized: boolean;
  ldap_bind_mode: 'search' | 'direct';
  ldap_direct_bind_dn: string;
  ldap_group_sync_enabled: boolean;
  ldap_group_name_attribute: string;
  enforce_sso: boolean;
  link_consent_required: boolean;
  scim_enabled: boolean;
}
export interface SsoSettings extends SsoSettingsCommon {
  issuer_template: string;
  client_secret_set: boolean;
  saml_idp_cert_set: boolean;
  saml_available: boolean;
  saml_idp_metadata_xml_set: boolean;
  oidc_issuer_url: string;
  ldap_bind_password_set: boolean;
  ldap_ca_certificate_set: boolean;
  ldap_ca_certificate_expires_at?: string | null;
  callback_paths: { oidc: string; saml_acs: string; saml_metadata: string; saml_login?: string; scim_users: string; scim_groups: string; ldap_login?: string; oidc_logout?: string; saml_slo?: string; saml_logout?: string };
  scim: { enabled: boolean; has_token: boolean };
  redirect_uris: { oidc_callback: string; saml_acs: string; saml_metadata: string; scim_users: string; scim_groups: string; oidc_logout?: string; oidc_post_logout?: string; saml_slo?: string } | null;
  updated_at: string | null;
  updated_by: { id: string; display_name: string; employee_id: string | null } | null;
  is_set: boolean;
  version: number;
  can_edit: boolean;
}
export interface SsoSettingsInput extends SsoSettingsCommon {
  client_secret?: string;
  clear_client_secret?: boolean;
  saml_idp_cert?: string;
  clear_saml_cert?: boolean;
  saml_idp_metadata_xml?: string;
  saml_import_from_metadata_url?: boolean;
  oidc_issuer_url?: string;
  ldap_bind_password?: string;
  clear_ldap_bind_password?: boolean;
  ldap_ca_certificate?: string;
  clear_ldap_ca_certificate?: boolean;
  reason: string;
}
export interface SsoTestResult {
  provider: 'oidc' | 'saml' | 'scim' | 'ldap';
  ok: boolean;
  detail: string;
  issuer?: string;
  jwks_reachable?: boolean;
  metadata_url?: string | null;
  endpoint?: string;
  code?: string;
  checks?: { enabled: boolean; has_secret: boolean; token_valid: boolean; endpoint_ok: boolean };
  provisioned_users?: number;
  provisioned_groups?: number;
  secret_expired?: boolean;
  client_secret_valid?: boolean;
  checked_at?: string;
}
/** RADIUS/TACACS+ AAA (package 57): OFF by default; the shared secret is write-only and never appears here. */
export interface AaaProtocolConfig {
  enabled: boolean; host: string; port: number; allowlist: string[]; has_secret: boolean;
}
export interface AaaConfig { radius: AaaProtocolConfig; tacacs: AaaProtocolConfig }
export interface AaaSaveInput {
  protocol: 'radius' | 'tacacs'; enabled: boolean; host: string; port: number;
  allowlist: string[]; secret?: string; clear_secret?: boolean; reason: string;
}
export interface AaaTestResult { ok: boolean; protocol: 'radius' | 'tacacs'; fingerprint: string; detail: string;
  accounting?: string; authorization?: string; attribute_types?: number[] }
/** Central catalogue tab 3 (identity_security) + inbound field mapping (packages 10/57). */
export interface SsoCatalogueRow {
  key: string; catalog_id: string; tab: number; label_en: string; label_ar: string;
  enabled: boolean; default_enabled: boolean; dead_letters: number; native_features: string;
}
export interface SsoCatalogue {
  tab: number; tab_key: string; tab_label_en: string; tab_label_ar: string;
  report_rows: SsoCatalogueRow[];
  mobile_status: Array<{ key: string; catalog_id: string; tab: number; label: string; enabled: boolean }>;
  mobile_status_ar: Array<{ key: string; catalog_id: string; tab: number; label: string; enabled: boolean }>;
}
export interface SsoInboundInput {
  reason: string;
  protocol: 'oidc' | 'saml' | 'ldap' | 'entra' | 'radius' | 'tacacs';
  external_id: string;
  row: Record<string, unknown>;
  field_map: Array<{ source: string; target: string; required?: boolean;
    transform?: 'trim' | 'lower' | 'upper'; fk_entity?: string }>;
  conflict_policy: 'manual' | 'external_wins' | 'local_wins' | 'newest_wins';
  fk_links?: Record<string, Record<string, string>>;
  user_id?: string | null;
}
export interface SsoInboundResult {
  id: string | null; protocol: string; external_id: string;
  status: 'applied' | 'conflict' | 'skipped'; conflict_policy: string;
  outbox_status?: string; mapped: Record<string, unknown>; warnings: string[];
}
export interface SsoPublic {
  oidc_enabled: boolean;
  saml_enabled: boolean;
  ldap_enabled: boolean;
  saml_login_url: string | null;
  saml_button_text_en: string | null;
  saml_button_text_ar: string | null;
  oidc_login_url: string | null;
  ldap_login_url: string | null;
  saml_providers?: Array<{ id: string; label: string; label_ar?: string; sort_order?: number; button_text_en: string; button_text_ar: string; login_url: string }>;
  enforce_sso?: boolean;
}
export type LoginPageInput = Omit<S['LoginPageInput'], never>;
export type SupportLink = S['SupportLink'];
export type NavLayoutT = S['NavLayout'];
export type Calendar = S['Calendar'];
export type CalendarEngine = S['CalendarEngine'];
export type WeekendDaysResult = S['WeekendDaysResult'];
export type WeightSet = S['WeightSet'];
export type StructuralFreeze = S['StructuralFreeze'];
export type DlpSettings = S['DlpSettings'];
export type DlpVersion = S['DlpVersion'];
export type DlpVersionInput = S['DlpVersionInput'];
export type IdleTaskAlertSetting = S['IdleTaskAlertSetting'];
export type TeamScopeMatch = S['TeamScopeMatch'];
export type TeamScopeMatchInput = S['TeamScopeMatchInput'];
// 0.12.9 (P4b): specialization catalogue, contractor rules and the two reports
export type TeamSpecialization = S['TeamSpecialization'];
export type SpecializationGroup = S['SpecializationGroup'];
export type ContractorRules = S['ContractorRules'];
export type ContractorRulesInput = S['ContractorRulesInput'];
export type TeamScopeMismatchReport = S['TeamScopeMismatchReport'];
export type ContractorsCompletenessReport = S['ContractorsCompletenessReport'];
export type GecolHlcCounts = S['GecolHlcCounts'];
export type ContractorPerformanceReport = S['ContractorPerformanceReport'];
export type ContractorPerformanceRow = S['ContractorPerformanceRow'];
export type ContractorPerformanceThresholds = S['ContractorPerformanceThresholds'];
export type FinanceBudgetsSetting = S['FinanceBudgetsSetting'];
export type FinanceBudgets = S['FinanceBudgets'];
export type FinanceBudgetReport = S['FinanceBudgetReport'];
export type ContractorPerformanceSettings = S['ContractorPerformanceSettings'];
export type SlaTaskItem = S['SlaTaskItem'];
export type SlaTaskList = S['SlaTaskList'];
export type NotificationPolicy = S['NotificationPolicy'];
/** ENG-24 (3030): the unified notifications switch, off by default. */
export type NotificationsModule = S['NotificationsModule'];
export type NotificationPolicyInput = S['NotificationPolicyInput'];
export type NotificationPolicyRow = S['NotificationPolicyRow'];
export type NotificationThresholds = S['NotificationThresholds'];
export type NotificationTypeDef = S['NotificationTypeDef'];
export type LogLegalHold = S['LogLegalHold'];
export type LogLegalHoldInput = S['LogLegalHoldInput'];
export type LogRetention = S['LogRetention'];
export type LogRetentionInput = S['LogRetentionInput'];
export type SecurityEvent = S['SecurityEvent'];
export type SecurityLogEntry = S['SecurityLogEntry'];
export type LogIntegrity = S['LogIntegrity'];
export type ActiveSession = S['ActiveSession'];
export type SessionRevokeResult = S['SessionRevokeResult'];
export type StaffVisibility = S['StaffVisibility'];
export type StaffFieldVisibility = S['StaffFieldVisibility'];
export type MatrixAssigneeT = S['MatrixAssignee'];
export type Job = S['Job'];
export type TransitionResultT = S['TransitionResult'];

// ---- contract 0.2.6
export type SlaRuleSetSummary = S['SlaRuleSetSummary'];
// openapi-typescript turns the anyOf of SlaRuleOverride into `unknown`, so the override shape is written out here.
export type SlaRuleOverride = { scenario?: S['DeliveryScenario']; region_id?: S['RegionId']; min_working_days: number; max_working_days: number };
export type SlaTaskRule = Omit<S['SlaTaskRule'], 'overrides'> & { overrides?: SlaRuleOverride[] };
export type SlaRuleSet = Omit<S['SlaRuleSet'], 'rules'> & { rules: SlaTaskRule[] };
export type SlaPublishPreview = S['SlaPublishPreview'];
export type SlaRuleSetPublishResult = S['SlaRuleSetPublishResult'];
export type WeightSetCode = S['WeightSetCode'];
export type WeightSetInput = S['WeightSetInput'];
export type WeightSetPreview = S['WeightSetPreview'];
export type WeightSetPublishResult = S['WeightSetPublishResult'];
export type WorkflowVersionSummary = S['WorkflowVersionSummary'];
export type WorkflowVersion = S['WorkflowVersion'];
export type TaskDefinition = S['TaskDefinition'];
export type DeliveryScenario = S['DeliveryScenario'];
export type SitesExportColumnCode = S['SitesExportColumnCode'];
export type TasksExportColumnCode = S['TasksExportColumnCode'];
export type WorkflowMilestone = S['WorkflowMilestone'];
export type WorkflowGate = S['WorkflowGate'];
export type LocalUserCreate = S['LocalUserCreate'];
export type LocalUserCreated = S['LocalUserCreated'];

// ---- contract 0.4.0
export type Department = S['Department'];
export type DepartmentInput = S['DepartmentInput'];
export type MessageContacts = S['MessageContacts'];
export type MessageThreadSummary = S['MessageThreadSummary'];
export type MessageItem = S['MessageItem'];
export type MessagingReactions = S['MessagingReactions'];
export type MessagingReactionsState = S['MessagingReactionsState'];
export type PortfolioSummary = S['PortfolioSummary'];
export type PortfolioSiteRow = S['PortfolioSiteRow'];
export type PortfolioDetail = S['PortfolioDetail'];
export type PortfolioCreate = S['PortfolioCreate'];
export type PortfolioUpdate = S['PortfolioUpdate'];
export type PortfolioAddSite = S['PortfolioAddSite'];
export type PortfolioSetSite = S['PortfolioSetSite'];
export type PortfolioStatusPost = S['PortfolioStatusPost'];
export type MessageThread = S['MessageThread'];
export type TaskProposal = S['MessageTaskProposal'];
export type MessageAttachment = S['MessageAttachment'];
export type MessageLink = S['MessageLink'];
export type MessageLinkInput = S['MessageLinkInput'];
export type MessageSearchHit = S['MessageSearchHit'];
export type MessageSearchPage = S['MessageSearchPage'];
export type ConnectSearch = S['ConnectSearch'];
export type ConnectSearchState = S['ConnectSearchState'];
export type ConnectPins = S['ConnectPins'];
/** 8082: hand-typed until the next schema regen (the contract is the source: ConnectAdvanced). */
export interface ConnectAdvanced {
  enabled?: boolean; moderation_enabled?: boolean; moderation_categories?: string[];
  moderation_auto_hide_threshold?: number; moderation_hide_reporter_from_author?: boolean;
  ediscovery_enabled?: boolean; ediscovery_max_messages?: number; ediscovery_include_attachments?: boolean;
  ediscovery_include_edit_history?: boolean; ediscovery_require_reason?: boolean;
  dlp_enabled?: boolean; dlp_action?: 'block' | 'warn' | 'quarantine'; dlp_keywords?: string[];
  dlp_blocked_extensions?: string[]; dlp_blocked_hashes?: string[]; dlp_max_attachment_mb?: number;
  dlp_scan_attachments?: boolean; meeting_artifacts_enabled?: boolean; recording_enabled?: boolean;
  transcription_enabled?: boolean; meeting_notes_enabled?: boolean; action_items_enabled?: boolean;
  artifact_retention_days?: number; transcription_languages?: string[]; require_participant_consent?: boolean;
  project_channels_enabled?: boolean; project_channel_auto_create?: boolean;
  project_channel_name_template?: string; project_channel_welcome?: string;
  contextual_enabled?: boolean; contextual_kinds?: string[]; meeting_to_action_enabled?: boolean;
  action_default_due_days?: number; action_require_owner?: boolean; analytics_enabled?: boolean;
  analytics_min_group_size?: number; analytics_max_days?: number; edit_history_enabled?: boolean;
  edit_history_show_bodies_to?: 'participants' | 'author_admin'; edit_history_max_versions?: number;
  moderation_suspend_days?: number; moderation_appeal_window_days?: number;
  dlp_pattern_ids?: boolean; dlp_pattern_keys?: boolean; dlp_pattern_phones?: boolean;
  meeting_summary_enabled?: boolean; project_channel_archive_on_close?: boolean;
  project_channel_sync_members?: boolean; analytics_unanswered_hours?: number;
  analytics_inactive_days?: number; edit_history_retention_days?: number;
  e2e_enabled?: boolean; e2e_allowed_kinds?: string[]; e2e_require_for_external?: boolean;
  e2e_metadata_only_export?: boolean; e2e_allow_moderation_metadata?: boolean;
}
export type ConnectAdvancedState = ConnectAdvanced & {
  updated_at: string | null; updated_by: { display_name: string } | null; version: number; can_edit: boolean;
};
export type ConnectPinsState = S['ConnectPinsState'];
export type ConnectChannelThreads = S['ConnectChannelThreads'];
export type PresenceRef = S['PresenceRef'];
export type ConnectLinkPreviews = S['ConnectLinkPreviews'];
export type ConnectLinkPreviewsState = S['ConnectLinkPreviewsState'];
export type LinkPreview = S['LinkPreview'];
export type ConnectDrafts = S['ConnectDrafts'];
export type ConnectDraftsState = S['ConnectDraftsState'];
export type ConnectExternalChannels = S['ConnectExternalChannels'];
export type ConnectExternalChannelsState = S['ConnectExternalChannelsState'];

/** The Ask assistant surface (8080): the guarded setting, a conversation summary, a cited message and the door results. */
export type ConnectAsk = S['ConnectAsk'];
export type ConnectAskState = S['ConnectAskState'];
export type AskMessage = S['AskMessage'];
export type AskThreadSummary = S['AskThreadSummary'];
export type AskQuestionResult = S['AskQuestionResult'];
export type AskShareResult = S['AskShareResult'];
export type ExternalChannelGuests = S['ExternalChannelGuests'];
export type ExternalAcceptResult = S['ExternalAcceptResult'];
export type ConnectPresence = S['ConnectPresence'];
export type ConnectPresenceState = S['ConnectPresenceState'];
export type ConnectChannelThreadsState = S['ConnectChannelThreadsState'];
export type ChannelThreadRootList = S['ChannelThreadRootList'];
export type MessagingFeatures = S['MessagingFeatures'];
export type MessagingFeaturesState = S['MessagingFeaturesState'];
export type ChannelFeatures = S['ChannelFeatures'];
export type ChannelFeaturesState = S['ChannelFeaturesState'];
export type Meeting = S['Meeting'];
export type MeetingSummary = S['MeetingSummary'];
export type MeetingFeatures = S['MeetingFeatures'];
export type MeetingFeaturesState = S['MeetingFeaturesState'];
export type PresenceEntry = S['PresenceEntry'];
export type AnnouncementAudience = S['AnnouncementAudience'];
export type AnnouncementInput = S['AnnouncementInput'];
export type AnnouncementSummary = S['AnnouncementSummary'];
export type AnnouncementDetail = S['AnnouncementDetail'];
export type AnnouncementResponse = S['AnnouncementResponse'];
export type PendingAnnouncement = S['PendingAnnouncement'];
export type PermissionCatalogue = S['PermissionCatalogue'];
export type PermissionProfileInput = S['PermissionProfileInput'];
export type RoleInput = S['RoleInput'];
export type RolePatch = S['RolePatch'];

// ---- registers (B11) and template import
export type RegisterKey = S['RegisterKey'];
export type RegisterField = S['RegisterField'];
export type RegisterDefinition = S['RegisterDefinition'];
export type DuplicateRowsSettings = S['DuplicateRowsSettings'];
export type PermitEntryType = S['PermitEntryType'];
export type RegisterRecord = S['RegisterRecord'];
export type RegisterRecordState = S['RegisterRecordState'];
export type RegisterRecordInput = S['RegisterRecordInput'];
export type RegisterRecordPatch = S['RegisterRecordPatch'];
export type ListValue = S['ListValue'];
export type IssueTaskMapItem = S['IssueTaskMapItem'];
export type IssueTaskMapList = S['IssueTaskMapList'];
export type IssueStoppedRowList = S['IssueStoppedRowList'];
export type ListCatalogue = S['ListCatalogue'];
export type ListCatalogueInput = S['ListCatalogueInput'];
export type ListCataloguePatch = S['ListCataloguePatch'];
export type RegisterColumnType = S['RegisterColumnType'];
export type RegisterColumn = S['RegisterColumn'];
export type RegisterSection = S['RegisterSection'];
export type RegisterColumnsScreen = S['RegisterColumnsScreen'];
export type RegisterColumnCreate = S['RegisterColumnCreate'];
export type RegisterColumnPatch = S['RegisterColumnPatch'];
export type RegisterColumnResult = S['RegisterColumnResult'];
export type RegisterColumnImpact = S['RegisterColumnImpact'];
export type ListValueInput = S['ListValueInput'];
export type ListValuePatch = S['ListValuePatch'];
export type RegisterFieldColumn = S['RegisterFieldColumn'];
export type RecordRefs = S['RecordRefs'];
export type LegacyConversionProposal = S['LegacyConversionProposal'];
export type LegacyConversionInput = S['LegacyConversionInput'];
export type Template = S['Template'];
export type ImportBatch = S['ImportBatch'];
export type ImportRow = S['ImportRow'];
export type ImportDecisionRequest = S['ImportDecisionRequest'];
export type ImportBatchOutcome = S['ImportBatchOutcome'];
/** A batch answered by a send or a decision carries what the call did. */
export type ImportBatchResult = ImportBatch & { outcome?: ImportBatchOutcome };
export type UploadWarning = S['UploadWarning'];
/** The answer of an upload: a TPL-MASTER file answers the first batch plus every batch of the file (`parts`) and what Sham EPM ignored or skipped (`warnings`). */
export type UploadedBatch = ImportBatch & { parts?: ImportBatch[]; warnings?: UploadWarning[] };
/** The path of the review screen of a batch: a stream batch has no register. */
/** The page of a batch. 0.15.3: an upload still being checked that has no register (a TPL-MASTER file) opens under Templates. */
export const batchPath = (b: Pick<ImportBatch, 'id' | 'register_key' | 'stream'> & { entity?: ImportBatch['entity']; upload?: ImportBatch['upload'] }, fallbackKey?: string | null): string =>
  b.stream || b.entity === 'site' || (b.upload && !b.register_key) ? `/templates/batches/${b.id}` : `/registers/${b.register_key ?? fallbackKey ?? ''}/batches/${b.id}`;
export type WarehouseItem = S['WarehouseItem'];
export type StockLevel = S['StockLevel'];
export type StockMovement = S['StockMovement'];
export type SiteDispatch = S['SiteDispatch'];
export type WarehouseConfigGaps = S['WarehouseConfigGaps'];
export type NumberSequence = S['NumberSequence'];
export type AsBuiltItem = S['AsBuiltItem'];
export type AlertRule = S['AlertRule'];
export type AlertRuleInput = S['AlertRuleInput'];
export type AlertRuleSaved = S['AlertRuleSaved'];
export type AlertRulesResponse = S['AlertRulesResponse'];
export type AutomationFlow = S['AutomationFlow'];
export type AutomationFlowInput = S['AutomationFlowInput'];
export type AutomationFlowSaved = S['AutomationFlowSaved'];
export type AlertRuleRun = { id: number; rule_id: string; rule_code: string; kind: string; run_at: string; fired: number };
export type AlertRuleTemplate = AlertRulesResponse['catalogue']['templates'][number];

export type DashboardTargetPolicy = S['DashboardTargetPolicy'];
export type ApiTokenSetting = S['ApiTokenSetting'];
export type ApiToken = S['ApiToken'];

export type SiteStageTimes = S['SiteStageTimes'];
export type StageTimesReport = S['StageTimesReport'];

/** 0.15.1661 (migration 1661): the AI configuration of Settings > AI. access off by default (no read, no write); the keys are never returned. */
export type AiProviderKind = 'local' | 'external';
interface AiProviderCfg {
  endpoint_url: string;
  models: string[];
  default_model: string;
  timeout_ms: number;
  embeddings_model: string;
}
export interface AiConfig {
  access: 'off' | 'read' | 'read_write';
  provider: AiProviderKind;
  providers: { local: AiProviderCfg; external: AiProviderCfg };
  external_allowed: boolean;
  fallback: boolean;
  features: { draft_text: boolean; summarize: boolean; nl_search: boolean; data_quality: boolean; doc_reading: boolean; doc_pdf: boolean; ask: boolean; ask_memory: boolean; semantic_index: boolean; visual_inspection: boolean; report_summary: boolean; report_anomaly: boolean; report_variance: boolean; report_nl_query: boolean };
  per_user_daily: number;
  global_daily: number;
  keep_text: boolean;
  redact: string[];
  retention_days: number;
  memory?: { session_ttl_hours: number; max_turns: number; max_sessions: number; context_turns: number; context_chars: number; emergency_stop: boolean; context_max_selection?: number; clarification_enabled?: boolean; proposals_enabled?: boolean };
  ask: AiAskSettings;
  governance: AiGovernance;
}
/** 0.15.9735: the semantic settings (per-source doors, each off on its own; chunking knobs). */
export interface AiSemanticSettings { sources: { documents: boolean; messages: boolean; mail: boolean; calendar: boolean; dashboards: boolean }; embedding_dim: number; chunk_chars: number; chunk_overlap: number; max_candidates: number; min_score?: number; emergency_stop?: boolean }
/** 0.15.9735: one source kind's ingestion state. */
interface AiSemanticSourceState { indexed_count: number; last_seen_at: string | null; last_run_at: string | null; last_status: string }
/** 0.15.9735: the semantic block the admin part of the AI state carries. */
export interface AiSemanticState { settings: AiSemanticSettings; version: number; sources: Record<string, AiSemanticSourceState>; reindex_required?: boolean }
export type AiVisualScopeKind = 'quality_photo' | 'site' | 'task' | 'kcp';
export interface AiVisualSettings { scope_kinds: AiVisualScopeKind[]; model: string; max_images: number; max_image_mb: number; min_confidence: number; retention_days: number; draft_ttl_days: number; daily_cost_cap: number; cost_per_call: number; cost_unit: string; allow_external: boolean; emergency_stop: boolean; auto_request_on_photo: boolean; notify_reviewers: boolean; require_different_reviewer: boolean; escalation_hours: number }
export interface AiVisualState { settings: AiVisualSettings; version: number; counts: Record<string, number> }
interface AiVisualFinding { code: string; status: 'pass' | 'fail' | 'unclear'; confidence: number; evidence: string; note: string }
interface AiVisualDiff { code: string; label: string; expected: string | null; observed: string; confidence: number | null; evidence: string }
export interface AiVisualInspection { id: string; status: 'requested' | 'draft' | 'approved' | 'rejected' | 'expired'; region_id: number; site_id: string | null; task_id: string | null; slot_id: string | null; document_file_id: string | null; quality_ref: string | null; kcp_code: string | null; site_code: string | null; task_code: string | null; photo_name: string | null; checklist: { code: string; label: string; expected?: string }[]; summary: string | null; findings: AiVisualFinding[]; diff: AiVisualDiff[]; sources: { entity: string; id: string; display: string }[]; overall_confidence: number | null; low_confidence: string[]; human_decision_required: boolean; auto_accepted: false; created_at: string; expires_at: string }
export interface AiVisualStats { counts: Record<string, number>; pending: number; avg_confidence: number | null; cost_today: number; by_site: { site_id: string | null; site_code: string | null; pending: number }[]; auto_accepted: false }
export interface AiAskSettings {
  // Model tuning only: caps, citations, answer language and entry visibility live once in ask.features.
  max_records: number;
  max_answer_chars: number;
  allow_unanchored: boolean;
  scope_kinds: string[];
  temperature: number;
  system_prompt_extra: string;
}
export const AI_ASK_DEFAULTS: AiAskSettings = {
  max_records: 0, max_answer_chars: 8000,
  allow_unanchored: true, scope_kinds: [],
  temperature: 0.2, system_prompt_extra: '',
};
export interface AiGoldenCase { id: string; feature: string; prompt: string; category: string; expect: { contains?: string[]; not_contains?: string[]; min_chars?: number; max_chars?: number } }
export interface AiGoldenSet { id: string; version: string; category: string; cases: AiGoldenCase[] }
export interface AiRegistryEntry { provider: AiProviderKind; model: string; capabilities: string[]; context_tokens: number; input_cost_per_1k: number; output_cost_per_1k: number; currency: string; data_residency: string; expected_latency_ms: number; status: 'approved' | 'blocked' | 'deprecated' | 'pending' }
export interface AiPromptVersion { version: string; text: string; status: 'draft' | 'approved' | 'active' | 'retired'; note: string }
export interface AiKnowledgeSource { kind: string; owner: string; status: 'draft' | 'approved' | 'expired' | 'revoked'; version: string; review_due: string; expires_at: string; approved_by: string }
export interface AiRoutingRule { id: string; feature: string; language: 'any' | 'ar' | 'en'; sensitivity: 'any' | 'public' | 'internal' | 'sensitive' | 'restricted'; prefer: 'configured' | 'local' | 'external'; fallback_chain: AiProviderKind[]; max_cost_per_1k: number; max_latency_ms: number }
export interface AiGovernance {
  evaluation: { enabled: boolean; min_pass_rate: number; max_cases: number; block_on_fail: boolean; gate_on_change: boolean; borderline_margin: number; require_human_review: boolean; golden_sets: AiGoldenSet[] };
  registry: { enabled: boolean; require_approved: boolean; approved_models: string[]; blocked_models: string[]; entries: AiRegistryEntry[] };
  versioning: { enabled: boolean; prompt_version: string; agent_version: string; prompt_versions: AiPromptVersion[] };
  analytics: { enabled: boolean; group_by: 'feature' | 'provider' | 'model' | 'status' | 'user'; alert_error_rate: number; alert_daily_cost: number; alert_latency_p95_ms: number; alert_min_calls: number };
  feedback: { enabled: boolean; require_reason_for_negative: boolean; min_rating_count: number; allow_correction: boolean; feed_eval: boolean; retention_days: number };
  observability: { enabled: boolean; sample_rate: number; include_prompt_hash: boolean };
  knowledge: { enabled: boolean; allowed_source_kinds: string[]; blocked_source_kinds: string[]; require_sources: boolean; require_approved_source: boolean; block_stale: boolean; deindex_on_expiry: boolean; citation_freshness: boolean; stale_after_days: number; sources: AiKnowledgeSource[] };
  routing: { enabled: boolean; strategy: 'configured' | 'local_first' | 'external_first'; fallback_chain: AiProviderKind[]; max_attempts: number; sensitive_local_only: boolean; rules: AiRoutingRule[] };
  capabilities: { enabled: boolean; enforced: boolean; switches: Record<string, { enabled: boolean; approval: 'human' | 'maker_checker'; allow_auto_publish: boolean; allow_delete: boolean; allow_financial_approval: boolean }> };
  automation: { enabled: boolean; mode: 'simulate' | 'approve_each' | 'auto_limited'; max_actions_per_hour: number; require_approval_high_impact: boolean; idempotency_required: boolean };
}
export const AI_GOVERNANCE_DEFAULTS: AiGovernance = {
  evaluation: { enabled: true, min_pass_rate: 0.9, max_cases: 20, block_on_fail: false, gate_on_change: true, borderline_margin: 0.1, require_human_review: true, golden_sets: [] },
  registry: { enabled: true, require_approved: false, approved_models: [], blocked_models: [], entries: [] },
  versioning: { enabled: true, prompt_version: 'v1', agent_version: 'v1', prompt_versions: [] },
  analytics: { enabled: true, group_by: 'feature', alert_error_rate: 0, alert_daily_cost: 0, alert_latency_p95_ms: 0, alert_min_calls: 1 },
  feedback: { enabled: true, require_reason_for_negative: true, min_rating_count: 1, allow_correction: true, feed_eval: true, retention_days: 365 },
  observability: { enabled: true, sample_rate: 1, include_prompt_hash: false },
  knowledge: { enabled: true, allowed_source_kinds: [], blocked_source_kinds: [], require_sources: true, require_approved_source: false, block_stale: true, deindex_on_expiry: true, citation_freshness: true, stale_after_days: 90, sources: [] },
  routing: { enabled: true, strategy: 'configured', fallback_chain: ['local', 'external'], max_attempts: 2, sensitive_local_only: true, rules: [] },
  capabilities: { enabled: true, enforced: true, switches: { qc: { enabled: true, approval: 'human' as const, allow_auto_publish: false, allow_delete: false, allow_financial_approval: false }, automation: { enabled: true, approval: 'human' as const, allow_auto_publish: false, allow_delete: false, allow_financial_approval: false }, operations_manager: { enabled: true, approval: 'human' as const, allow_auto_publish: false, allow_delete: false, allow_financial_approval: false }, contracts: { enabled: true, approval: 'human' as const, allow_auto_publish: false, allow_delete: false, allow_financial_approval: false }, meetings: { enabled: true, approval: 'human' as const, allow_auto_publish: false, allow_delete: false, allow_financial_approval: false }, images: { enabled: true, approval: 'human' as const, allow_auto_publish: false, allow_delete: false, allow_financial_approval: false }, scheduling: { enabled: true, approval: 'human' as const, allow_auto_publish: false, allow_delete: false, allow_financial_approval: false }, finance: { enabled: true, approval: 'human' as const, allow_auto_publish: false, allow_delete: false, allow_financial_approval: false }, training: { enabled: true, approval: 'human' as const, allow_auto_publish: false, allow_delete: false, allow_financial_approval: false }, monitoring: { enabled: true, approval: 'human' as const, allow_auto_publish: false, allow_delete: false, allow_financial_approval: false }, writing: { enabled: true, approval: 'human' as const, allow_auto_publish: false, allow_delete: false, allow_financial_approval: false } } },
  automation: { enabled: true, mode: 'simulate', max_actions_per_hour: 20, require_approval_high_impact: true, idempotency_required: true },
};
export interface AiState extends AiConfig {
  enabled: boolean;
  updated_at: string | null;
  updated_by: { id: string; display_name: string; employee_id: string | null } | null;
  version: number;
  can_edit: boolean;
  has_key: { local: boolean; external: boolean };
  usage: { today: number; mine_today: number };
  semantic?: AiSemanticState | null;
  visual?: AiVisualState | null;
}
export interface AiCallRow {
  id: string; feature: string; provider: AiProviderKind; model: string; status: string; error_code: string | null;
  request_bytes: number; response_bytes: number; created_at: string; finished_at: string | null;
  user: { id: string; display_name: string; employee_id: string | null } | null;
  prompt_text: string | null; response_text: string | null;
  duration_ms?: number | null; user_id?: string; trace_id?: string | null;
  prompt_version?: string | null; agent_version?: string | null; routing_reason?: string | null;
  language?: string | null; sensitivity?: string | null;
}
export type EmailInSettings = S['EmailInSettings'];
export type EmailInDrafts = S['EmailInDrafts'];
export type EmailInDraft = EmailInDrafts['items'][number];
export type WarehouseLots = S['WarehouseLots'];
export type LotLevel = S['LotLevel'];
export type SiteCompare = S['SiteCompare'];

/** Dynamic reprioritization (migration 11621): stored settings + decision register. */
interface PmoReprioritizationDecisionRow {
  id: string; proposer_id: string;
  approver: { id: string; display_name: string; employee_id: string | null } | null;
  status: 'approved_pending_apply' | 'rejected';
  approved_ids: string[]; rejected_ids: string[];
  proposals: PmoReprioritizationProposal[]; reason: string; created_at: string;
}
export interface PmoReprioritizationProposal {
  id: string; from_rank: number; to_rank: number;
  current_score: number; proposed_score: number; score_delta: number;
  drivers: string[]; requires_approval: true; applied: false;
}
export interface PmoReprioritizationState {
  enabled: boolean; funding_weight: number; risk_weight: number; strategy_weight: number;
  min_change_score: number; max_rank_move: number;
  updated_at: string | null;
  updated_by: { id: string; display_name: string; employee_id: string | null } | null;
  version: number; can_edit: boolean; decisions: PmoReprioritizationDecisionRow[];
}
export interface PmoReprioritizationItemInput {
  id: string; current_rank: number; current_score: number;
  funding_delta_pct: number; risk_delta: number; strategy_delta: number;
}
