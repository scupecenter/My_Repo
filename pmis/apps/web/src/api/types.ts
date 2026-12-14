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
export type RegionHealth = S['RegionHealth'];
export type SiteWeeklyStatusDraft = S['SiteWeeklyStatusDraft'];
export type RegionHealthBoard = S['RegionHealthBoard'];
export type TransitionResult = S['TransitionResult'];
export type Page<T> = { items: T[]; page: S['PageInfo'] };
/** W8 (0.15.64): the counts of a site-data list (every row the caller may see, the rows matching the filters) and the result of a pasted list of Site IDs. */
export type ListCounts = S['ListCounts'];
export type PastedSearchResult = S['PastedSearch'];
export type CountedPage<T> = Page<T> & { counts?: ListCounts; search?: PastedSearchResult };
export type Region = S['Region'];
export type SiteListItem = S['SiteListItem'];
export type SiteDetail = S['SiteDetail'];
export type SiteImportStatus = S['SiteImportStatus'];
export type SiteWorkflowLocksResult = S['SiteWorkflowLocksResult'];
export type SiteDataGap = S['SiteDataGap'];
export type SiteDraft = S['SiteDraft'];
export type SiteDraftInput = S['SiteDraftInput'];
export type SiteDraftStatus = S['SiteDraftStatus'];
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
export type AllowedAction = S['AllowedAction'];
export type Stream = S['Stream'];
export type ViewRef = S['ViewRef'];
export type View = S['View'];
export type StreamStatus = S['StreamStatus'];
/** `GET /sites/{id}/tasks`: `streams` are the streams of the site's workflow version; each stage carries its `stream_code`. */
export type SiteTasks = { workflow_version: number; streams?: Stream[]; views?: View[]; stages: { code: string; stream_code?: string | null; name_en: string; name_ar?: string | null; tasks: TaskSummary[] }[] };
export type BallInCourt = S['BallInCourt'];
export type LockReason = S['LockReason'];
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

// ---- phase 3b
export type DelegationTargetKind = S['DelegationTargetKind'];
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
export type SecurityRoleAccessRole = S['SecurityRoleAccessRole'];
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
export type PasskeySignInOptions = S['PasskeySignInOptions'];
export type UiIdentity = S['UiIdentity'];
export type UiAsset = S['UiAsset'];
export type UiPublicIdentity = S['UiPublicIdentity'];
export type DashboardFinanceReaders = S['DashboardFinanceReaders'];
export type UiBrand = S['UiBrand'];
export type FieldForms = S['FieldForms'];
export type FieldFormKind = S['FieldFormKind'];
export type FieldFormField = S['FieldFormField'];
export type FieldFormSubmission = S['FieldFormSubmission'];
export type CapacityPlanSettings = S['CapacityPlanSettings'];
export type CapacityPlan = S['CapacityPlan'];
/** PMO-04 (0.15.9669, migration 9669): dated resource allocation, request-and-commit, conflicts and simulation. */
export type PmoWorkforceState = S['PmoWorkforceState'];
export type PmoWorkforceRow = S['PmoWorkforceRow'];
export type PmoAllocation = S['PmoAllocation'];
export type PmoAllocationSettings = S['PmoAllocationSettings'];
export type PmoAllocationList = S['PmoAllocationList'];
export type PmoAllocationConflict = S['PmoAllocationConflict'];
export type PmoAllocationConflicts = S['PmoAllocationConflicts'];
export type PmoAllocationSkills = S['PmoAllocationSkills'];
export type PmoAllocationSimulation = S['PmoAllocationSimulation'];
export type PmoAllocationSimulationList = S['PmoAllocationSimulationList'];
export type PmoAllocationSimulationResult = S['PmoAllocationSimulationResult'];
export type PmoAllocationReallocationPreview = S['PmoAllocationReallocationPreview'];
export type CapacityCell = S['CapacityCell'];
export type LoginPage = S['LoginPage'];
export type LoginPagePublic = S['LoginPagePublic'];
export type SigninBlock = S['SigninBlock'];
export type SigninBlockPublic = S['SigninBlockPublic'];
export type LoginPageInput = Omit<S['LoginPageInput'], never>;
export type LoginBgSlot = S['LoginBgSlot'];
export type SupportLink = S['SupportLink'];
export type NavLayoutT = S['NavLayout'];
export type NavHeadingT = S['NavHeading'];
export type NavSubHeadingT = S['NavSubHeading'];
export type Calendar = S['Calendar'];
export type CalendarEngine = S['CalendarEngine'];
export type WeekendDaysResult = S['WeekendDaysResult'];
export type SlaRule = S['SlaRule'];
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
export type ContractorProblem = S['ContractorProblem'];
export type TeamScopeMismatchReport = S['TeamScopeMismatchReport'];
export type TeamScopeMismatchRow = S['TeamScopeMismatchRow'];
export type ContractorsCompletenessReport = S['ContractorsCompletenessReport'];
export type GecolHlcCounts = S['GecolHlcCounts'];
export type ContractorPerformanceReport = S['ContractorPerformanceReport'];
export type ContractorPerformanceRow = S['ContractorPerformanceRow'];
export type ContractorPerformanceThresholds = S['ContractorPerformanceThresholds'];
export type FinanceBudgetsSetting = S['FinanceBudgetsSetting'];
export type FinanceBudgets = S['FinanceBudgets'];
export type FinanceBudgetReport = S['FinanceBudgetReport'];
export type FinanceBudgetReportLine = S['FinanceBudgetReportLine'];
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
export type SecurityOutcome = S['SecurityOutcome'];
export type SecurityLogEntry = S['SecurityLogEntry'];
export type LogIntegrity = S['LogIntegrity'];
export type ActiveSession = S['ActiveSession'];
export type SessionRevokeResult = S['SessionRevokeResult'];
export type StaffVisibility = S['StaffVisibility'];
export type StaffFieldVisibility = S['StaffFieldVisibility'];
export type MatrixAssigneeT = S['MatrixAssignee'];
export type Job = S['Job'];
export type ExportColumnCode = S['ExportColumnCode'];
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
export type DepartmentRef = S['DepartmentRef'];
export type MessageContacts = S['MessageContacts'];
export type MessageThreadSummary = S['MessageThreadSummary'];
export type MessageItem = S['MessageItem'];
export type MessageThread = S['MessageThread'];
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
// ---- 0.12.5 (P5): the list catalogue (Q104), the new field types, the Meetings conversion (Q111)
export type ListRef = S['ListRef'];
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
/** 0.14.4: the background run of a big New sites batch (status `processing`). */
export type ImportBatchProgress = S['ImportBatchProgress'];
export type ImportRow = S['ImportRow'];
export type ImportDecisionRequest = S['ImportDecisionRequest'];
export type ImportBatchOutcome = S['ImportBatchOutcome'];
/** A batch answered by a send or a decision carries what the call did. */
export type ImportBatchResult = ImportBatch & { outcome?: ImportBatchOutcome };
export type UploadWarning = S['UploadWarning'];
/** The answer of an upload: a TPL-MASTER file answers the first batch plus every batch of the file (`parts`) and what Sham PMIS ignored or skipped (`warnings`). */
export type UploadedBatch = ImportBatch & { parts?: ImportBatch[]; warnings?: UploadWarning[] };
/** The path of the review screen of a batch: a stream batch has no register. */
/** The page of a batch. 0.15.3: an upload still being checked that has no register (a TPL-MASTER file) opens under Templates. */
export const batchPath = (b: Pick<ImportBatch, 'id' | 'register_key' | 'stream'> & { entity?: ImportBatch['entity']; upload?: ImportBatch['upload'] }, fallbackKey?: string | null): string =>
  b.stream || b.entity === 'site' || (b.upload && !b.register_key) ? `/templates/batches/${b.id}` : `/registers/${b.register_key ?? fallbackKey ?? ''}/batches/${b.id}`;
export type WarehouseItem = S['WarehouseItem'];
export type StockLevel = S['StockLevel'];
export type StockMovement = S['StockMovement'];
export type SiteDispatch = S['SiteDispatch'];
export type SiteDispatchLine = S['SiteDispatchLine'];
export type DispatchNeedStatus = S['DispatchNeedStatus'];
export type RegionVendor = S['RegionVendor'];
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
export type AutomationFlowsResponse = S['AutomationFlowsResponse'];
export type AutomationFlowPreview = S['AutomationFlowPreview'];
export type AutomationFlowLog = S['AutomationFlowLog'];
export type AlertRuleRun = { id: number; rule_id: string; rule_code: string; kind: string; run_at: string; fired: number };
export type AlertRuleTemplate = AlertRulesResponse['catalogue']['templates'][number];

export type DashboardTargetPolicy = S['DashboardTargetPolicy'];
export type ApiTokenSetting = S['ApiTokenSetting'];
export type ApiToken = S['ApiToken'];

export type SiteStageTimes = S['SiteStageTimes'];
export type StageTimesReport = S['StageTimesReport'];

/** 0.15.1661 (migration 1661): the AI configuration of Settings > AI. access off by default (no read, no write); the keys are never returned. */
export type AiProviderKind = 'local' | 'external';
export interface AiProviderCfg {
  endpoint_url: string;
  models: string[];
  default_model: string;
  timeout_ms: number;
}
export interface AiConfig {
  access: 'off' | 'read' | 'read_write';
  provider: AiProviderKind;
  providers: { local: AiProviderCfg; external: AiProviderCfg };
  external_allowed: boolean;
  fallback: boolean;
  features: { draft_text: boolean; summarize: boolean; nl_search: boolean; data_quality: boolean; doc_reading: boolean };
  per_user_daily: number;
  global_daily: number;
  keep_text: boolean;
  redact: string[];
  retention_days: number;
}
export interface AiState extends AiConfig {
  enabled: boolean;
  updated_at: string | null;
  updated_by: { id: string; display_name: string; employee_id: string | null } | null;
  version: number;
  can_edit: boolean;
  has_key: { local: boolean; external: boolean };
  usage: { today: number; mine_today: number };
}
export interface AiCallRow {
  id: string; feature: string; provider: AiProviderKind; model: string; status: string; error_code: string | null;
  request_bytes: number; response_bytes: number; created_at: string; finished_at: string | null;
  user: { id: string; display_name: string; employee_id: string | null } | null;
  prompt_text: string | null; response_text: string | null;
}
export type EmailInSettings = S['EmailInSettings'];
export type EmailInDrafts = S['EmailInDrafts'];
export type EmailInDraft = EmailInDrafts['items'][number];
export type WarehouseLots = S['WarehouseLots'];
export type LotLevel = S['LotLevel'];
export type StockMovementLot = S['StockMovementLot'];
export type SiteCompare = S['SiteCompare'];

/** Dynamic reprioritization (migration 11621): stored settings + decision register. */
export interface PmoReprioritizationDecisionRow {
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
