import { AiSettingsController } from './ai-settings.controller';
import { AiReaderSettingsController } from './ai-reader-settings.controller';
import { BiSettingsController } from './bi-settings.controller';
import { PmoSettingsController } from './pmo-settings.controller';
import { PmoPathSettingsController } from './pmo-path-settings.controller';
import { PmoGovernanceSettingsController } from './pmo-governance-settings.controller';
import { RolloutPlanSettingsController } from './rollout-plan-settings.controller';
import { PmoFeaturesSettingsController } from './pmo-features-settings.controller';
import { PmoPredictiveSettingsController } from './pmo-predictive-settings.controller';
import { PmoExportsSettingsController } from './pmo-exports-settings.controller';
import { MaskedFieldsController } from './masked-fields.controller';
import { ConnectMobileSettingsController } from './connect-mobile-settings.controller';
import { ConnectMobileSettingsRoutesController } from './connect-mobile-settings-routes.controller';
import { CustomWidgetsSettingsController } from './custom-widgets-settings.controller';
import { WarehouseLotsSettingsController } from './warehouse-lots-settings.controller';
import { FileLimitsController } from './file-limits.controller';
import { MeetingCarrySettingsController } from './meeting-carry-settings.controller';
import { MessagingSettingsController } from './messaging-settings.controller';
import { ConnectAdvancedSettingsController } from './connect-advanced-settings.controller';
import { ChannelsSettingsController } from './channels-settings.controller';
import { MeetingsSettingsController } from './meetings-settings.controller';
import { KnowledgeBaseSettingsController } from './knowledge-base-settings.controller';
import { TasksSettingsController } from './tasks-settings.controller';
import { TaskDefinitionsController } from './task-definitions.controller';
import { CalendarController } from './calendar.controller';
import { SlaController } from './sla.controller';
import { IssueStoppedSettingsController } from './issue-stopped-settings.controller';
import { StructurePolicyController } from './structure-policy.controller';
import { RegisterStateController } from './register-state.controller';
import { RegisterRulesController } from './register-rules.controller';
import { TaskSourceRulesController } from './task-source-rules.controller';
import { RegisterLinksController } from './register-links.controller';
import { NotificationIntelligenceController } from './notification-intelligence.controller';
import { PmiCommunicationsSettingsController } from './pmi-communications-settings.controller';
import { SnagsSettingsController } from './snags-settings.controller';
import { AskSettingsController } from './ask-settings.controller';
import { TrainingModeController } from './training-mode.controller';
import { SiteHealthSettingsController } from './site-health-settings.controller';
import { DashboardSettingsController } from './dashboard-settings.controller';
import { PortfolioInsightSettingsController } from './portfolio-insight-settings.controller';
import { GoalsSettingsController } from './goals-settings.controller';
import { PmSchedulesSettingsController } from './pm-schedules-settings.controller';
import { SchedulesController } from './schedules.controller';
import { DashboardTargetPolicyController } from './dashboard-target-policy.controller';
import { SupportAccessSettingsController } from './support-access-settings.controller';
import { DownloadLocksController } from './download-locks.controller';
import { SecurityLocksController } from './security-locks.controller';
import { WeightsController } from './weights.controller';
import { KanbanSettingsController } from './kanban-settings.controller';
import { LogsAdminSettingsController } from './logs-admin-settings.controller';
import { NewDeviceController } from './new-device.controller';
import { ApiTokensSettingsController } from './api-tokens-settings.controller';
import { AccessTransparencyController } from './access-transparency.controller';
import { AiWriteSettingsController } from './ai-write-settings.controller';
import { CapacitySettingsController } from './capacity-settings.controller';
import { OpsLimitsController } from './ops-limits.controller';
import { JobRegistryController } from './job-registry.controller';
import { LinkFillsController } from './link-fills.controller';
import { LinkDeriveController } from './link-derive.controller';
import { GuestAccessSettingsController } from './guest-access-settings.controller';
import { ExternalGatewaySettingsController } from './external-gateway-settings.controller';
import { PmoAllocationSettingsController } from './pmo-allocation-settings.controller';
import { PmoWorkforceSettingsController } from './pmo-workforce-settings.controller';
import { PmoReprioritizationSettingsController } from './pmo-reprioritization-settings.controller';
import { EmailInSettingsController } from './email-in-settings.controller';
import { DashboardFinanceController } from './dashboard-finance.controller';
import { DataQualitySettingsController } from './data-quality-settings.controller';
import { HubController } from './hub.controller';
import { SnapshotWeekdayController } from './snapshot-weekday.controller';
import { DashboardTabActivitiesController } from './dashboard-tab-activities.controller';
import { DashboardSiteComplexityController } from './dashboard-site-complexity.controller';
import { ProgressRagController } from './progress-rag.controller';
import { PortfolioSettingsController } from './portfolio-settings.controller';
import { ProjectsSettingsController } from './projects-settings.controller';
import { ChangeLogController } from './change-log.controller';
import { OutboundController } from './outbound.controller';
import { GithubAdminController } from './github-admin.controller';
import { InboundAdminController } from './inbound-admin.controller';
import { ErpAdminController } from './erp-admin.controller';
import { ExternalSettingsController } from './external-settings.controller';
import { M365FilesController } from './m365-files-settings.controller'; // 99966 sharepoint/onedrive (own line)
import { SlackSettingsController } from './slack-settings.controller';
import { SlackAdminController } from './slack-admin.controller';
import { TeamsSettingsController } from './teams-settings.controller';
import { JiraSettingsController } from './jira-settings.controller';
import { ZoomSettingsController } from './zoom-settings.controller';
import { GoogleMeetSettingsController } from './google-meet-settings.controller';
import { IntegrationFrameworkController } from './integration-framework.controller';
import { SelfHealingController } from './self-healing.controller'; // 12702 (own line)
import { ForecastMethodController } from './forecast-method.controller';
import { CurveSourceController } from './curve-source.controller';
import { DashboardFlowSettingsController } from './dashboard-flow-settings.controller';
import { ForecastWindowController } from './forecast-window.controller';
import { WarrantyDefaultMonthsSettingsController } from './warranty-default-months-settings.controller';
import { FieldFormsSettingsController } from './field-forms-settings.controller';
import { PasskeySettingController } from './passkey-setting.controller';
import { SecurityPagesController } from './security-pages.controller';
import { ClientErrorsSettingsController } from './client-errors-settings.controller';
import { ApiPerfController } from './api-perf.controller';
import { ScenarioSettingsController } from './scenario-settings.controller';
import { PmoDemandSettingsController } from './pmo-demand-settings.controller';
import { PmoBusinessCaseSettingsController } from './pmo-business-case-settings.controller';
import { ContractorsSettingsController } from './contractors-settings.controller';
import { CompanyScoreSettingsController } from './company-score-settings.controller';
import { AdvancedOpsSettingsController } from './advanced-ops-settings.controller';
import { CompanyRecordsSettingsController } from './company-records-settings.controller';
import { CompanyOnboardingSettingsController } from './company-onboarding-settings.controller';
import { WikiSettingsController } from './wiki-settings.controller';
import { SiteMergeController } from './site-merge.controller';
import { BoardPackSettingsController } from './board-pack-settings.controller';
import { ReportSettingsInsightsController } from './report-settings-insights.controller';
import { DailyPlanSettingsController } from './daily-plan-settings.controller';
import { LibraryMenuSettingsController } from './library-menu-settings.controller';
import { FinanceBudgetSettingsController } from './finance-budget-settings.controller';
import { EntityKindsSettingsController } from './entity-kinds-settings.controller';
import { LinkTypesSettingsController } from './link-types-settings.controller';
import { FileSourcesSettingsController } from './file-sources-settings.controller';
import { PmoFinanceSettingsController } from './pmo-finance-settings.controller';
import { M365SsoController, SamlAdminController, SsoSettingsController } from './sso-settings.controller';
import { UpdaterController } from './updater.controller';
import { ArchitectureOpsController } from './architecture-ops.controller';
import { ArchitectureOpsService } from './architecture-ops.service';
import { SupportCentreController } from './support-centre.controller';
import { UpdaterService } from './updater.service';
import { SupportCentreService } from './support-centre.service';

import { ContractorsPortalSettingsController } from './contractors-portal.controller';
import { GovernanceTailoringSettingsController } from './governance-tailoring.controller';
import { MethodologySettingsController } from './methodology.controller';
import { MethodologyLinkageController } from './methodology-linkage.controller';
import { ObservabilityController } from './observability.controller';
import { PrivateDestinationsController } from './private-destinations.controller';
import { PrivateDestinationsService } from './private-destinations.service';
import { ObservabilityService } from '../platform/observability.service';
import { OtelInterceptor } from '../platform/otel.interceptor';
/**
 * Every settings controller confined under settings/ and wired through
 * app.module, in registration order. Settings routes carry a literal
 * 'settings' first segment and no other controller route can shadow them,
 * so grouping them here preserves matching. The ai, bi and pmo settings
 * controllers register here too, so no area module imports settings/
 * (that import closed the 94-module cycle through the settings hub).
 */
export const SETTINGS_CONTROLLERS = [
  AiSettingsController, AiReaderSettingsController, BiSettingsController, PmoSettingsController, PmoPathSettingsController, PmoGovernanceSettingsController, RolloutPlanSettingsController, PmoFeaturesSettingsController, PmoPredictiveSettingsController, PmoExportsSettingsController,
  MaskedFieldsController, ConnectMobileSettingsController, ConnectMobileSettingsRoutesController, CustomWidgetsSettingsController,
  WarehouseLotsSettingsController, FileLimitsController, MeetingCarrySettingsController, MessagingSettingsController,
  ConnectAdvancedSettingsController, ChannelsSettingsController, MeetingsSettingsController, KnowledgeBaseSettingsController,
  TasksSettingsController, TaskDefinitionsController, CalendarController, SlaController,
  IssueStoppedSettingsController, StructurePolicyController, RegisterStateController, RegisterRulesController,
  TaskSourceRulesController, RegisterLinksController, NotificationIntelligenceController, PmiCommunicationsSettingsController,
  SnagsSettingsController, AskSettingsController, TrainingModeController, SiteHealthSettingsController,
  DashboardSettingsController, PortfolioInsightSettingsController, GoalsSettingsController, PmSchedulesSettingsController,
  SchedulesController, DashboardTargetPolicyController, SupportAccessSettingsController, DownloadLocksController,
  SecurityLocksController, WeightsController, KanbanSettingsController, LogsAdminSettingsController,
  NewDeviceController, ApiTokensSettingsController, AccessTransparencyController, AiWriteSettingsController,
  CapacitySettingsController, OpsLimitsController, JobRegistryController, LinkFillsController,
  LinkDeriveController, GuestAccessSettingsController, ExternalGatewaySettingsController, PmoAllocationSettingsController, PmoWorkforceSettingsController,
  PmoReprioritizationSettingsController, EmailInSettingsController, DashboardFinanceController, DataQualitySettingsController,
  HubController, SnapshotWeekdayController, DashboardTabActivitiesController, DashboardSiteComplexityController,
  ProgressRagController, PortfolioSettingsController, ProjectsSettingsController, ChangeLogController,
  OutboundController, GithubAdminController, InboundAdminController, ErpAdminController,
  ExternalSettingsController, SlackSettingsController, TeamsSettingsController, JiraSettingsController, ZoomSettingsController,
  GoogleMeetSettingsController, SlackAdminController, M365FilesController, IntegrationFrameworkController, SelfHealingController, ForecastMethodController, CurveSourceController,
  DashboardFlowSettingsController, ForecastWindowController, WarrantyDefaultMonthsSettingsController, FieldFormsSettingsController,
  PasskeySettingController, SecurityPagesController, ClientErrorsSettingsController, ApiPerfController,
  ScenarioSettingsController, PmoDemandSettingsController, PmoBusinessCaseSettingsController, ContractorsSettingsController,
  CompanyScoreSettingsController, AdvancedOpsSettingsController, CompanyRecordsSettingsController, CompanyOnboardingSettingsController,
  WikiSettingsController, SiteMergeController, BoardPackSettingsController, ReportSettingsInsightsController,
  DailyPlanSettingsController, LibraryMenuSettingsController, FinanceBudgetSettingsController, EntityKindsSettingsController,
  LinkTypesSettingsController, FileSourcesSettingsController, PmoFinanceSettingsController,
  SsoSettingsController, M365SsoController, SamlAdminController, ContractorsPortalSettingsController,
  // Governance/methodology settings doors register with the settings
  // bundle (their own files live in settings/); registering them from
  // the governance/methodology bundles pulled settings back into the
  // module import cycle. Appended last, as they mounted after every
  // other settings controller before.
  GovernanceTailoringSettingsController, MethodologySettingsController, MethodologyLinkageController,
];

/**
 * Support centre, tickets, break-glass and the on-prem pull updater
 * (#4417, items 118-129) as two lists spread into app.module.ts at the
 * exact positions their direct registrations held, so the app.module
 * import ceiling holds without changing route or provider order.
 */
export const SUPPORT_UPDATER_CONTROLLERS = [UpdaterController, SupportCentreController, ArchitectureOpsController];
export const SUPPORT_UPDATER_PROVIDERS = [UpdaterService, SupportCentreService, ArchitectureOpsService];
export const SUPPORT_UPDATER_CONTROLLERS = [UpdaterController, SupportCentreController];
export const SUPPORT_UPDATER_PROVIDERS = [UpdaterService, SupportCentreService];

/**
 * OpenTelemetry + SLO (999698, item 39/79) wired through this list at the
 * exact positions its direct registrations held in app.module.ts, so the
 * app.module import ceiling holds (521) without changing route, provider
 * or interceptor order. The controller stays confined under settings/;
 * the service and interceptor stay in observability/ (settings-automation
 * layer, same as settings/ and automation-tower/).
 */
export const OBSERVABILITY_CONTROLLERS = [ObservabilityController, PrivateDestinationsController];
export const OBSERVABILITY_PROVIDERS = [ObservabilityService, PrivateDestinationsService];
export { OtelInterceptor };
