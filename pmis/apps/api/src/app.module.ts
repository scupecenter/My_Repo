import { CLIENT_SETUP_CONTROLLERS, CLIENT_SETUP_PROVIDERS, PERF_UI_CONTROLLERS, PERF_UI_PROVIDERS } from './perf/perf-ui.providers';
import { Design48ConnectController } from './ai-design48/connect.controller';
import { Design48ConnectService } from './ai-design48/connect.service';
import { Design48DomainController } from './ai-design48/domain.controller';
import { Design48DomainService } from './ai-design48/domain.service';
import { ConnectMobileSettingsController } from './connect-mobile/connect-mobile-settings.controller';
import { ConnectMobileController } from './connect-mobile/connect-mobile.controller';
import { ConnectMobileService } from './connect-mobile/connect-mobile.service';
import { MobilePushService } from './connect-mobile/mobile-push.service';
import { Design48FoundationController } from './ai-design48/foundation.controller';
import { Design48Ask29Controller } from './ai-design48/ask29.controller';
import { Design48Ask29Service } from './ai-design48/ask29.service';
import { Design48FoundationService } from './ai-design48/foundation.service';
import { DashboardFlowController, DashboardFlowSettingsController } from './dashboard/dashboard-flow.controller';
import { AI_CONTROLLERS, AI_PROVIDERS } from './ai/ai-area.providers';
import { MaskedFieldsController } from './auth/masked-fields.controller';
import { MaskedFieldsService } from './auth/masked-fields.service';
import { DashboardFlowService } from './dashboard/dashboard-flow.service';
import { Module } from '@nestjs/common';
import { BI_CONTROLLERS, BI_PROVIDERS } from './bi/bi.providers';
import { PMO_REPORTS_CONTROLLERS, PMO_REPORTS_PROVIDERS } from './pmo-reports/pmo-reports.providers';
import { REPORTS_CONTROLLERS, REPORTS_PROVIDERS } from './reports/reports.providers';
import { PMO_BUNDLE_CONTROLLERS, PMO_BUNDLE_PROVIDERS, PMO_EXPORTS_CONTROLLERS, PMO_EXPORTS_PROVIDERS, PMO_FOUNDATION_CONTROLLERS, PMO_FOUNDATION_PROVIDERS, PMO_RISK_CONTROLLERS, PMO_RISK_PROVIDERS } from './pmo/pmo-area.providers';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { AccessService } from './access/access.service';
import { KnowledgeBaseController, KnowledgeBaseSettingsController } from './knowledge-base/knowledge-base.controller';
import { KnowledgeBaseService } from './knowledge-base/knowledge-base.service';
import { AnnouncementsController, MeAnnouncementsController } from './announcements/announcements.controller';
import { AnnouncementsService } from './announcements/announcements.service';
import { AssignmentsController } from './assignments/assignments.controller';
import { AssignmentsService } from './assignments/assignments.service';
import { CalendarController } from './calendar/calendar.controller';
import { CalendarService } from './calendar/calendar.service';
import { SearchController } from './search/search.controller';
import { SearchService } from './search/search.service';
import { EnginesController } from './engines/engines.controller';
import { EnginesService } from './engines/engines.service';
import { AsBuiltItemsService } from './warehouse/as-built-items.service';
import { AsBuiltItemsController, NumberSequencesController, WarehouseController } from './warehouse/warehouse.controller';
import { WarehouseService } from './warehouse/warehouse.service';
import { WarehouseLotsController } from './warehouse/warehouse-lots.controller';
import { WarehouseLotsService } from './warehouse/warehouse-lots.service';
import { MaterialsFlowService } from './warehouse/materials-flow.service';
import { WarehouseConfigService } from './warehouse/warehouse-config.service';
import { ImportService } from './templates/import.service';
import { ImportJobsService } from './templates/import-jobs.service';
import { ImportBatchesController, TemplatesController } from './templates/templates.controller';
import { TemplatesService } from './templates/templates.service';
import { UploadInterceptor } from './imports/upload.interceptor';
import { RegistersController } from './registers/registers.controller';
import { RegisterColumnsController, RegisterStateController, StructurePolicyController, StructureProposalsController } from './registers/register-columns.controller';
import { RegisterRulesController } from './registers/register-rules.controller';
import { LinkFillsController } from './registers/link-fills.controller';
import { LinkFillsService } from './registers/link-fills.service';
import { LinkDeriveController } from './registers/link-derive.controller';
import { LinkDeriveService } from './registers/link-derive.service';
import { TaskSourceRulesController } from './registers/task-source-rules.controller';
import { TaskSourceRulesService } from './registers/task-source-rules.service';
import { RegisterLinksController } from './registers/register-links.controller';
import { JobRegistryController } from './jobs/job-registry.controller';
import { JobRegistryService } from './jobs/job-registry.service';
import { SiteMergeController } from './sites/site-merge.controller';
import { SiteMergeService } from './sites/site-merge.service';
import { RegisterRulesService } from './registers/register-rules.service';
import { RegisterLinksService } from './registers/register-links.service';
import { RegisterColumnsService } from './registers/register-columns.service';
import { CustomRegistersController } from './custom-registers/custom-registers.controller';
import { IntakeFormsController, PublicIntakeController } from './intake/intake.controller';
import { IntakeFormsService, PublicIntakeService } from './intake/intake.service';
import { CustomRegistersService } from './custom-registers/custom-registers.service';
import { StructureProposalsService } from './registers/structure-proposals.service';
import { RegistersService } from './registers/registers.service';
// P5 (migration 0057): the list catalogue
import { ListCataloguesController } from './registers/list-catalogues.controller';
import { ListCataloguesService } from './registers/list-catalogues.service';
import { FollowController } from './follow/follow.controller';
import { FollowService } from './follow/follow.service';
import { PresenceController } from './presence/presence.controller';
import { LabelsController } from './labels/labels.controller';
import { LabelsService } from './labels/labels.service';
import { RecordTemplatesController } from './record-templates/record-templates.controller';
import { RecordTemplatesService } from './record-templates/record-templates.service';
import { WikiController, WikiSettingsController } from './wiki/wiki.controller';
import { WikiService } from './wiki/wiki.service';
import { SavedViewsController } from './views/saved-views.controller';
import { AskController } from './ask/ask.controller';
import { AskService } from './ask/ask.service';
import { SavedViewsService } from './views/saved-views.service';
import { FilterCatalogService } from './views/filter-catalog.service';
import { InsightsController } from './insights/insights.controller';
import { InsightsService } from './insights/insights.service';
import { StageTimesController } from './insights/stage-times.controller';
import { StageTimesService } from './insights/stage-times.service';
import { PmoWbsController } from './pmo-wbs/pmo-wbs.controller';
import { Wbs21Controller } from './pmo-wbs21/wbs21.controller';
import { Wbs21Service } from './pmo-wbs21/wbs21.service';
import { PmoWbsService } from './pmo-wbs/pmo-wbs.service';
import { KnowledgeController } from './knowledge/knowledge.controller';
import { KnowledgeService } from './knowledge/knowledge.service';
import { PmiCommunicationsSettingsController, NotificationIntelligenceController, NotificationsController } from './notifications/notifications.controller';
import { NotificationPersonalController } from './notifications/notification-personal.controller';
import { NotificationPersonalService } from './notifications/notification-personal.service';
import { NotificationsService } from './notifications/notifications.service';
import { NotificationCenterService } from './notifications/notification-center.service';
import { StatusUpdatesController } from './status-updates/status-updates.controller';
import { WeeklyDraftController } from './status-updates/weekly-draft.controller';
import { WeeklyDraftService } from './status-updates/weekly-draft.service';
import { StatusUpdatesService } from './status-updates/status-updates.service';
import { IssueStoppedController } from './issues/issue-stopped.controller';
import { IssueStoppedService } from './issues/issue-stopped.service';
import { SlaController } from './sla/sla.controller';
import { SlaService } from './sla/sla.service';
import { AuthController } from './auth/auth.controller';
import { AuthService } from './auth/auth.service';
import { LogHmacService } from './auth/log-hmac.service';
import { PasswordService } from './auth/password.service';
import { CspReportController } from './security/csp-report.controller';
import { ClientErrorsController } from './logs/client-errors.controller';
import { ApiPerfController } from './perf/api-perf.controller';
import { Perf57MeasureController } from './perf/perf57/perf57.controller';
import { Perf57MeasureService } from './perf/perf57/perf57.service';
import { ApiPerfInterceptor } from './perf/api-perf.interceptor';
import { ApiPerfService } from './perf/api-perf.service';
import { SettingsCoverageController } from './settings/settings-coverage.controller';
import { RateLimiter } from './auth/rate-limiter';
import { SessionGuard } from './auth/session.guard';
import { SessionService } from './auth/session.service';
import { StepUpService } from './auth/step-up.service';
import { SyslogService } from './auth/syslog.service';
import { PasswordResetService } from './auth/password-reset.service';
import { TwoFactorService } from './auth/two-factor.service';
import { UserStateService } from './auth/user-state.service';
import { IdempotencyService } from './db/idempotency.service';
import { ProblemFilter } from './db/problem.filter';
import { APP_CONFIG, AppConfig } from './config/config';
import { DocumentsController, LibraryController } from './documents/documents.controller';
import { DocumentsGridController } from './documents/grid.controller';
import { DocsGridService } from './documents/grid.service';
import { DocumentsService } from './documents/documents.service';
import { LibraryService } from './documents/library.service';
import { LegalHoldController } from './documents/legal-hold.controller';
import { LegalHoldService } from './documents/legal-hold.service';
import { StorageService } from './documents/storage.service';
import { PushController } from './push/push.controller';
import { PushService } from './push/push.service';
import { StorageJobsService } from './documents/storage-jobs.service';
import { DocumentTextController } from './documents/document-text.controller';
import { DocumentTextService } from './documents/document-text.service';
import { ZipService } from './documents/zip.service';
import { LibraryMenuController } from './library/library.controller';
import { LibraryMenuService } from './library/library.service';
import { DbService } from './db/db.service';
import { DbCallService } from './db/db-call.service';
import { APPROVAL_ENGINE_CONTROLLERS, APPROVAL_ENGINE_PROVIDERS, DESIGN48_AUTOMATION_CONTROLLERS, DESIGN48_AUTOMATION_PROVIDERS } from './approvals-engine/approval-engine.providers';
import { EsignController, ExternalSettingsController, ReleasesController, ScimController, SyncWebhookController, TeamsSettingsController, TeamsWebhookController } from './integrations/external-integrations.controller';
import { ATTENDANCE_AREA_CONTROLLERS, ATTENDANCE_AREA_PROVIDERS } from './attendance/attendance-area.providers';
import { SnagsController } from './qc/snags.controller';
import { WarehouseStockCardController } from './dashboard/warehouse-stock-card.controller';
import { SnagsService } from './qc/snags.service';
import { JobsService } from './jobs/jobs.service';
import { SchedulesController } from './schedules/schedules.controller';
import { SchedulesService } from './schedules/schedules.service';
import { TxInterceptor } from './auth/tx.interceptor';
import { PmSchedulesController } from './registers/pm-schedules.controller';
import { PmSchedulesService } from './registers/pm-schedules.service';
import { DashboardController } from './dashboard/dashboard.controller';
import { DashboardService } from './dashboard/dashboard.service';
import { DashboardAlertsStripService } from './dashboard/dashboard-alerts-strip.service';
import { DashboardCacheInvalidator, DashboardCacheService } from './dashboard/dashboard-cache.service';
import { DashboardSharesController } from './dashboard/dashboard-shares.controller';
import { DashboardSharesService } from './dashboard/dashboard-shares.service';
import { DashboardSettingsController } from './dashboard/dashboard-settings.controller';
import { DashboardSettingsService } from './dashboard/dashboard-settings.service';
import { PortfolioInsightController } from './portfolio-insight/portfolio-insight.controller';
import { PortfolioInsightService } from './portfolio-insight/portfolio-insight.service';
import { IssuesTrendController } from './dashboard/issues-trend.controller';
import { OnAirBoardController } from './dashboard/on-air-board.controller';
import { DashboardUserWidgetsController } from './dashboard/dashboard-user-widgets.controller';
import { DashboardUserWidgetsService } from './dashboard/dashboard-user-widgets.service';
import { SnapshotWeekdayController } from './dashboard/snapshot-weekday.controller';
import { SnapshotWeekdayService } from './dashboard/snapshot-weekday.service';
import { DashboardTabActivitiesController } from './dashboard/dashboard-tab-activities.controller';
import { DashboardSiteComplexityController } from './dashboard/dashboard-site-complexity.controller';
import { DashboardSiteComplexityService } from './dashboard/dashboard-site-complexity.service';
import { DashboardTabActivitiesService } from './dashboard/dashboard-tab-activities.service';
import { ProgressRagController } from './dashboard/progress-rag.controller';
import { ProgressRagService } from './dashboard/progress-rag.service';
import { PortfolioController } from './dashboard/portfolio.controller';
import { PortfolioService } from './dashboard/portfolio.service';
import { ProjectsController } from './dashboard/projects.controller';
import { ProjectsService } from './dashboard/projects.service';
import { RagThresholdsController } from './settings/rag-thresholds.controller';
import { RagThresholdsService } from './settings/rag-thresholds.service';
import { ChangeLogController } from './dashboard/change-log.controller';
import { ChangeLogService } from './dashboard/change-log.service';
import { OutboundController } from './integrations/outbound.controller';
import { ExternalIntegrationsService } from './integrations/external-integrations.service';
import { GithubAdminController, GithubController } from './integrations/github.controller'; // FT-14 (4263: GitHub inbound)
import { OutboundService } from './integrations/outbound.service';
import { GithubService } from './integrations/github.service'; // FT-14 (4263: GitHub inbound)
import { InboundAdminController, InboundReceiveController } from './integrations/inbound.controller';
import { InboundService } from './integrations/inbound.service';
import { ErpAdminController, ErpFeedController, ErpOpsController } from './integrations/erp.controller'; // 0.15.9569 (own line)
import { ErpIntegrationService } from './integrations/erp.service'; // 0.15.9569 (own line)
import { MarketplaceRequestsController } from './settings/marketplace-requests.controller'; // 0.15.5073 (own line)
import { MarketplaceRequestsService } from './settings/marketplace-requests.service'; // 0.15.5073 (own line)
import { CurveSourceController } from './dashboard/curve-source.controller';
import { CurveSourceService } from './dashboard/curve-source.service';
import { ProgressCurveController } from './dashboard/progress-curve.controller';
import { ProgressCurveService } from './dashboard/progress-curve.service';
import { ForecastMethodController } from './dashboard/forecast-method.controller';
import { ForecastMethodService } from './dashboard/forecast-method.service';
import { ForecastWindowController } from './dashboard/forecast-window.controller';
import { ForecastWindowService } from './dashboard/forecast-window.service';
import { SystemValuesController } from './settings/system-values.controller';
import { SystemValuesService } from './settings/system-values.service';
import { LicenseModuleGuard } from './sales-readiness/license-module.guard';
import { ScopedSettingsController } from './settings/scoped-settings.controller';
import { SettingsEngineController } from './settings/settings-engine.controller';
import { SettingsEngineService } from './settings/settings-engine.service';
import { ScopedSettingsService } from './settings/scoped-settings.service';
import { PmoTypeController } from './settings/pmo-type.controller';
import { PmoTypeService } from './settings/pmo-type.service';
import { GIS_AREA_CONTROLLERS, GIS_AREA_PROVIDERS } from './gis/gis-area.providers';
import { WarrantyDefaultMonthsController } from './dashboard/warranty-default-months.controller';
import { WarrantyDefaultMonthsService } from './dashboard/warranty-default-months.service';
import { FieldFormsController } from './field-forms/field-forms.controller';
import { FieldFormsService } from './field-forms/field-forms.service';
import { GoalsController } from './dashboard/goals.controller';
import { GoalsService } from './dashboard/goals.service';
import { DashboardActivityService } from './dashboard/dashboard-activity.service';
import { DashboardSparklinesService } from './dashboard/dashboard-sparklines.service';
import { SiteMapService } from './sites/site-map.service';
import { DashboardExtrasService } from './dashboard/dashboard-extras.service';
import { DashboardOpsController } from './dashboard/dashboard-ops.controller';
import { DashboardTargetPolicyController } from './dashboard/dashboard-target-policy.controller';
import { DashboardTargetPolicyService } from './dashboard/dashboard-target-policy.service';
import { DashboardOpsService } from './dashboard/dashboard-ops.service';
import { DashboardFinanceController } from './dashboard/dashboard-finance.controller';
import { DashboardFinanceService } from './dashboard/dashboard-finance.service';
import { DelayPeriodsController } from './dashboard/delay-periods.controller';
import { DelayPeriodsService } from './dashboard/delay-periods.service';
import { TaskChecklistController } from './workflow/task-checklist.controller';
import { TimeController } from './time/time.controller';
import { TimeService } from './time/time.service';
import { TaskChecklistService } from './workflow/task-checklist.service';
import { ProjectStatusService } from './dashboard/project-status.service';
import { WeightsController } from './dashboard/weights.controller';
import { WeightsService } from './dashboard/weights.service';
import { TeamScopeMatchController } from './settings/team-scope-match.controller';
import { TeamScopeMatchService } from './settings/team-scope-match.service';
import { GecolOrderWarningsController } from './settings/gecol-order-warnings.controller';
import { GecolOrderWarningsService } from './settings/gecol-order-warnings.service';
import { ImportsSettingsController } from './settings/imports-settings.controller';
import { TemplateNoticeSettingsController } from './settings/template-notice-settings.controller';
import { TemplateNoticeSettingsService } from './settings/template-notice-settings.service';
import { KanbanController } from './kanban/kanban.controller';
import { KanbanService } from './kanban/kanban.service';
import { ImportsSettingsService } from './settings/imports-settings.service';
import { NavLayoutController } from './settings/nav-layout.controller';
import { NavLayoutService } from './settings/nav-layout.service';
import { DeriveRulesController } from './settings/derive-rules.controller';
import { DeriveRulesService } from './settings/derive-rules.service';
import { ReadyNotifyController } from './settings/ready-notify.controller';
import { ReadyNotifyService } from './settings/ready-notify.service';
import { ApprovalLimitsController } from './settings/approval-limits.controller';
import { ApprovalLimitsService } from './settings/approval-limits.service';
import { MailPolicyController } from './settings/mail-policy.controller';
import { MailPolicyService } from './settings/mail-policy.service';
import { PartialCreditController } from './settings/partial-credit.controller';
import { PartialCreditService } from './settings/partial-credit.service';
import { MailKindsController } from './settings/mail-kinds.controller';
import { StartChecklistController } from './settings/start-checklist.controller';
import { StartChecklistService } from './settings/start-checklist.service';
import { MailKindsService } from './settings/mail-kinds.service';
import { StructuralFreezeController } from './settings/structural-freeze.controller';
import { StructuralFreezeService } from './settings/structural-freeze.service';
import { UiAssetsController, UiIdentityController, UiPublicController } from './settings/ui-identity.controller';
import { TrainingModeController } from './ops/training-mode.controller';
import { TrainingModeService } from './ops/training-mode.service';
import { FileLimitsController } from './file-limits/file-limits.controller';
import { FileLimitsService } from './file-limits/file-limits.service';
import { MeetingCarryController } from './meeting-carry/meeting-carry.controller';
import { MeetingCarryService } from './meeting-carry/meeting-carry.service';
import { OpsLimitsController } from './ops/ops-limits.controller';
import { OpsLimitsService } from './ops/ops-limits.service';
import { SigninBlockController } from './settings/signin-block.controller';
import { SigninBlockService } from './settings/signin-block.service';
import { CodeIntegrityService } from './security/code-integrity.service'; // code integrity fingerprint (9656, own line)
import { SecurityLocksController } from './security/security-locks.controller';
import { SecurityPagesController } from './security/security-pages.controller';
import { SecurityPagesService } from './security/security-pages.service';
import { SecurityLocksService } from './security/security-locks.service';
import { DownloadLocksController } from './security/download-locks.controller';
import { DownloadLocksService } from './security/download-locks.service';
import { SupportAccessController } from './security/support-access.controller';
import { AccessTransparencyController } from './security/access-transparency.controller';
import { ApiTokensController } from './security/api-tokens.controller';
import { ApiTokensService } from './security/api-tokens.service';
import { ApiTokenAuthService } from './auth/api-token-auth.service';
import { GuestAccessController } from './security/guest-access.controller';
import { GuestAccessService } from './security/guest-access.service';
import { SupportAccessService } from './security/support-access.service';
import { AccessTransparencyService } from './security/access-transparency.service';
import { NewDeviceController } from './security/new-device.controller';
import { NewDeviceService } from './auth/new-device.service';
import { PasskeyController, PasskeySettingController } from './security/passkeys.controller';
import { PasskeyService } from './auth/passkeys.service';
import { ExportLockInterceptor } from './security/export-lock';
import { UiIdentityService } from './settings/ui-identity.service';
import { CapacityController } from './capacity/capacity.controller';
import { CapacityService } from './capacity/capacity.service';
import { PmoAllocationController, PmoAllocationSettingsController, PmoAllocationSimulationsController, PmoWorkforceController, PmoWorkforceSettingsController, PmoReprioritizationSettingsController, PmoInitiationResourceDraftsController } from './pmo-allocation/pmo-allocation.controller';
import { PmoAllocationService } from './pmo-allocation/pmo-allocation.service';
import { LoginPageController } from './settings/login-page.controller';
import { LoginPageService } from './settings/login-page.service';
import { DataQualityController } from './data-quality/data-quality.controller';
import { DataQualityService } from './data-quality/data-quality.service';
import { HubController } from './engines-hub/hub.controller';
import { HubService } from './engines-hub/hub.service';
import { VoiceController } from './voice/voice.controller';
import { VoiceService } from './voice/voice.service';
import { MediaController } from './media/media.controller';
import { MediaService } from './media/media.service';
import { MediaAnnotationsController } from './media/media-annotations.controller';
import { MediaAnnotationsService } from './media/media-annotations.service';
import { MediaGeoController } from './media/geo.controller';
import { GeoService } from './documents/geo.service';
import { MediaExportService } from './media/media-export.service';
import { SettingsScreensController } from './settings/settings-screens.controller';
import { SettingsScreensService } from './settings/settings-screens.service';
import { AiWriteController } from './ai/ai-write.controller';
import { Design48PlcExternal9Controller } from './ai-design48/plc-external9.controller';
import { Design48PlcExternal9Service } from './ai-design48/plc-external9.service';
import { AiWriteService } from './ai/ai-write.service';
import { AlertRulesController } from './settings/alert-rules.controller';
import { AlertRulesService } from './settings/alert-rules.service';
import { AutomationFlowsService } from './jobs/automation-flows.service';
import { AutomationFlowsController } from './settings/automation-flows.controller';
import { LinkTriggersController } from './settings/link-triggers.controller';
import { LinkTriggersService } from './settings/link-triggers.service';
import { HistoricalWaiverController } from './settings/historical-waiver.controller';
import { HistoricalWaiverService } from './settings/historical-waiver.service';
import { DataResetController } from './settings/data-reset.controller';
import { DataResetService } from './settings/data-reset.service';
import { DataResetArchiveService } from './settings/data-reset-archive.service';
import { MaintenanceService } from './settings/maintenance.service';
import { SiteMasterController } from './site-master/site-master.controller';
import { CustomFieldsController } from './custom-fields/custom-fields.controller';
import { CustomFieldsService } from './custom-fields/custom-fields.service';
import { SiteMasterColumnsController } from './site-master/site-master-columns.controller';
import { SiteMasterColumnsService } from './site-master/site-master-columns.service';
import { SiteMasterService } from './site-master/site-master.service';
import { EntityRelatedController } from './relations/entity-related.controller';
import { EntityRelatedService } from './relations/entity-related.service';
import { EntityKindsController } from './relations/entity-kinds.controller';
import { EntityKindsService } from './relations/entity-kinds.service';
import { LinkTypesController } from './relations/link-types.controller';
import { LinkTypesService } from './relations/link-types.service';
import { FileSourcesController } from './relations/file-sources.controller';
import { FileSourcesService } from './relations/file-sources.service';
import { EnginesCatalogueController } from './engines/engines-catalogue.controller';
import { EnginesCatalogueService } from './engines/engines-catalogue.service';
import { P4cController } from './registers/p4c.controller';
import { FleetController } from './registers/fleet.controller';
import { FleetService } from './registers/fleet.service';
import { P4cService } from './registers/p4c.service';
import { DelegationsController } from './delegations/delegations.controller';
import { DelegationsService } from './delegations/delegations.service';
import { DepartmentsController } from './departments/departments.controller';
import { DepartmentsService } from './departments/departments.service';
import { GroupsController } from './groups/groups.controller';
import { GroupsService } from './groups/groups.service';
import { MatrixController } from './matrix/matrix.controller';
import { RecycleBinController } from './registers/recycle-bin.controller';
import { RecycleBinService } from './registers/recycle-bin.service';
import { MatrixService } from './matrix/matrix.service';
import { EmailChangeRequestsController, MeController, PhoneChangeRequestsController } from './me/me.controller';
import { MySessionsService } from './me/my-sessions.service';
import { NotifyAdminsService } from './me/notify-admins.service';
import { EmailChangesService, PhoneChangesService, ProfileService } from './me/profile.service';
import { MailPort } from './mail/mail.port';
import { UserMailPort } from './common/user-mail.port';
import { OutboxMail } from './mail/outbox-mail';
import { MeService } from './me/me.service';
import { PermissionsController } from './permissions/permissions.controller';
import { PermissionsService } from './permissions/permissions.service';
import { RegionsController } from './regions/regions.controller';
import { RegionsService } from './regions/regions.service';
import { RolesController } from './roles/roles.controller';
import { RolesService } from './roles/roles.service';
import { MessagesController } from './messages/messages.controller';
import { MessagingSettingsController } from './messages/messaging-settings.controller';
import { ConnectAskController } from './connect-ask/connect-ask.controller';
import { ConnectAskService } from './connect-ask/connect-ask.service';
import { ConnectAdvancedController, ConnectAdvancedSettingsController } from './connect-advanced/connect-advanced.controller';
import { ConnectAdvancedService } from './connect-advanced/connect-advanced.service';
import { ChannelsSettingsController } from './messages/channels-settings.controller';
import { MeetingsController } from './meetings/meetings.controller';
import { MeetingsSettingsController } from './meetings/meetings-settings.controller';
import { MeetingsService } from './meetings/meetings.service';
import { MessagesService } from './messages/messages.service';
import { PortfoliosController } from './portfolios/portfolios.controller';
import { PortfoliosService } from './portfolios/portfolios.service';
import { SitesController } from './sites/sites.controller';
import { SitesService } from './sites/sites.service';
import { SiteLocksService } from './sites/site-locks.service';
import { SiteDraftsController } from './sites/site-drafts.controller';
import { SiteDraftsService } from './sites/site-drafts.service';
import { UsersController } from './users/users.controller';
import { InvitationsController, PublicInvitationsController } from './invitations/invitations.controller';
import { InvitationsService } from './invitations/invitations.service';
import { UsersRepo } from './me/users.repo';
import { ApprovalsService } from './workflow/approvals.service';
import { MyDayService } from './workflow/my-day.service';
import { MyWorkService } from './workflow/my-work.service';
import { OverridesService } from './workflow/overrides.service';
import { TaskDetailService } from './workflow/task-detail.service';
import { TaskViewService } from './documents/task-view.service';
import { TasksController } from './workflow/tasks.controller';
import { WorkflowEditorController, TaskDefinitionsController } from './workflow/workflow-editor.controller';
import { WorkflowEditorService } from './workflow/workflow-editor.service';
import { WorkflowService } from './workflow/workflow.service';
import { UsersService } from './users/users.service';
import { AuditLogController, LogsAdminController, SecurityLogController } from './logs/logs.controller';
import { LogsService } from './logs/logs.service';
import { SecurityLogService } from './auth/security-log.service';
import { HealthChecks } from './health/health-checks';
import { JobRunsService } from './jobs/job-runs.service';
import { ScenarioSettingsController, SiteApplicabilityController } from './scenario/scenario.controller';
import { ScenarioService } from './scenario/scenario.service';
import { PmoDemandSettingsController, PmoDemandsController, PmoFundingScenariosController } from './pmo-demand/pmo-demand.controller';
import { PmoDemandService } from './pmo-demand/pmo-demand.service';
import { PmoBusinessCaseSettingsController, PmoBusinessCasesController } from './pmo-benefits/business-case.controller';
import { PmoBusinessCaseService } from './pmo-benefits/business-case.service';
import { Pmo14Controller } from './pmo14/pmo14.controller';
import { Pmo14Service } from './pmo14/pmo14.service';
import { IntegrityService } from './logs/integrity.service';
import { HealthController, MailController } from './mail/mail.controller';
import { MailService } from './mail/mail.service';
import { ReportsController } from './reports/reports.controller';
import { ReportsService } from './reports/reports.service';
import { ReportSchedulesService } from './reports/report-schedules.service';
import { MappingService } from './master-import/mapping.service';
import { MasterImportController, TemplateMappingController } from './master-import/master-import.controller';
import { MasterImportService } from './master-import/master-import.service';
import { ContractorsController } from './contractors/contractors.controller';
import { CompanyScoreController } from './contractors/company-score.controller';
import { CompanyScoreService } from './contractors/company-score.service';
import { AdvancedOpsController } from './advanced-ops/advanced-ops.controller';
import { AdvancedOpsService } from './advanced-ops/advanced-ops.service';
import { PmoStageGatesController } from './pmo/pmo-stage-gates.controller';
import { PmoStageGatesService } from './pmo/pmo-stage-gates.service';
import { ContractorsService } from './contractors/contractors.service';
import { CompanyOnboardingController } from './contractors/company-onboarding.controller';
import { CompanyOnboardingService } from './contractors/company-onboarding.service';
import { CompanyRecordsController } from './contractors/company-records.controller';
import { CompanyRecordsService } from './contractors/company-records.service';
import { ContractorPerformanceService } from './contractors/contractor-performance.service';
import { ExportsController } from './exports/exports.controller';
import { MasterExportService } from './exports/master-export.service';
import { WeeklyPackService } from './exports/weekly-pack.service';
import { PdfService } from './pdf/pdf.service';
import { ReportDesignsService } from './reports/report-designs.service';
import { ExportSchedulesService } from './exports/export-schedules.service';
import { ExportDoorController } from './exports/export-door.controller'; // 0.15.10900 engine unification G
import { ExportDoorService } from './exports/export-door.service'; // 0.15.10900
import { BoardPackController } from './board-pack/board-pack.controller';
import { BoardPackService } from './board-pack/board-pack.service';
import { ExportKindRegistry } from './exports/kinds'; // 0.15.10900
import { EnginesController as TemplateEnginesController } from './template-engine/engines.controller'; // 0.15.10900
import { ReportDesignerController } from './reports/report-designer.controller';
import { ReportDesignerService } from './reports/report-designer.service';
import { ImportProfileRegistry } from './imports/import-runner'; // 0.15.10900
import { PackVersionsController } from './reports/pmo-pack-versions.controller';
import { PackVersionsService } from './reports/pmo-pack-versions.service';
import { AbsencesController, ReassignmentController } from './reassignment/reassignment.controller';
import { AbsencesService } from './reassignment/absences.service';
import { DailyPlanController, DailyPlanSettingsController } from './daily-plan/daily-plan.controller';
import { DailyPlanService } from './daily-plan/daily-plan.service';
import { DataHubController } from './data-hub/data-hub.controller';
import { FinanceBudgetController } from './finance-hub/finance-budget.controller';
import { PmoFinanceController } from './finance-hub/pmo-finance.controller';
import { FinanceBudgetService } from './finance-hub/finance-budget.service';
import { PmoFinanceService } from './finance-hub/pmo-finance.service';
import { FinanceHubController } from './finance-hub/finance-hub.controller';
import { DataHubService } from './data-hub/data-hub.service';
import { FinanceHubService } from './finance-hub/finance-hub.service';
import { FinanceControlsService } from './finance-hub/finance-controls.service';
import { ContractLifecycleController } from './contract-lifecycle/contract-lifecycle.controller';
import { ContractLifecycleService } from './contract-lifecycle/contract-lifecycle.service';
import { ReassignmentService } from './reassignment/reassignment.service';
import { StaffRegistryController } from './staff-registry/staff-registry.controller';
import { StaffRegistryService } from './staff-registry/staff-registry.service';
import { DuplicateRowsSettingsController } from './settings/duplicate-rows-settings.controller';
import { DuplicateRowsSettingsService } from './settings/duplicate-rows-settings.service';
import { EntityLocksController } from './entity-locks/entity-locks.controller';
import { EntityLocksService } from './entity-locks/entity-locks.service';

import { CustomWidgetsController } from './dashboard/custom-widgets.controller';
import { MailboxController } from './mailbox/mailbox.controller';
import { MailboxService } from './mailbox/mailbox.service';
import { CustomWidgetsService } from './dashboard/custom-widgets.service';

export function appModuleFor(config: AppConfig) {
  @Module({
    controllers: [
      ...DESIGN48_AUTOMATION_CONTROLLERS, // ai-design48 automation wiring
      ...PERF_UI_CONTROLLERS, // perf ui + ai-design48 mobile wiring (perf-ui.providers)
      Design48ConnectController, // ai-design48 connect wiring
      Design48FoundationController, // ai-design48 foundation wiring
      Design48DomainController, // ai-design48 domain wiring
      ...BI_CONTROLLERS,
      ...AI_CONTROLLERS, MaskedFieldsController, // 1661/1843/9586 (own line)
      ConnectMobileSettingsController, ConnectMobileController, // 9732 (0.15.9732, Connect Mobile settings, devices, sync): own line
      ...PMO_REPORTS_CONTROLLERS, // 0.15.9649 (own line)
      CustomWidgetsController, // 0.15.594 (own line)
      MailboxController, // 2200 (0.15.75, M5): the Mail section (own line)
      CustomRegistersController,
      IntakeFormsController,
      PublicIntakeController,
      WarehouseLotsController, // 3822 (own line)
      FileLimitsController, // 0.15.2771 (own line)
      MeetingCarryController, // 0.15.6021 (own line)
      InvitationsController, PublicInvitationsController, // 0091: before UsersController, so /users/invitations is not read as /users/{user_id}
      AuthController, MeController, EmailChangeRequestsController, PhoneChangeRequestsController, UsersController, GroupsController, DepartmentsController, MessagesController, MessagingSettingsController, ConnectAskController, ConnectAdvancedController, ConnectAdvancedSettingsController, ChannelsSettingsController, MeetingsController, MeetingsSettingsController, Design48Ask29Controller,
      KnowledgeBaseController, KnowledgeBaseSettingsController, AnnouncementsController, MeAnnouncementsController, RegionsController, RolesController, PermissionsController, AssignmentsController,
      DocumentTextController, PushController, DelegationsController, SitesController, SiteDraftsController, TasksController, WorkflowEditorController, TaskDefinitionsController, CalendarController, SlaController, IssueStoppedController, RegistersController, RecycleBinController, RegisterColumnsController, StructureProposalsController, StructurePolicyController, MatrixController, EntityLocksController, WarehouseController, AsBuiltItemsController, NumberSequencesController, RegisterStateController, RegisterRulesController, TaskSourceRulesController, RegisterLinksController,
      NotificationIntelligenceController, PmiCommunicationsSettingsController, NotificationsController, NotificationPersonalController, ...ATTENDANCE_AREA_CONTROLLERS, FollowController, StatusUpdatesController, InsightsController, ...PMO_FOUNDATION_CONTROLLERS, TemplatesController, ImportBatchesController, DocumentsController, DocumentsGridController, LibraryController, SnagsController, PmoWbsController, Wbs21Controller, AskController,
TrainingModeController, DashboardController, DashboardSharesController, DashboardSettingsController, PortfolioInsightController, DashboardUserWidgetsController, GoalsController, PmSchedulesController, DashboardOpsController, DashboardTargetPolicyController, SupportAccessController, DownloadLocksController, UiPublicController, UiAssetsController, SecurityLocksController, DelayPeriodsController, WeightsController, TeamScopeMatchController, GecolOrderWarningsController, DeriveRulesController, ReadyNotifyController, MailKindsController, MailPolicyController, ImportsSettingsController, KanbanController, NavLayoutController, HistoricalWaiverController, SiteMasterController, SiteMasterColumnsController, CustomFieldsController, StructuralFreezeController, UiIdentityController, ...CLIENT_SETUP_CONTROLLERS, LoginPageController, SettingsScreensController, AlertRulesController, AutomationFlowsController, EntityRelatedController, EnginesCatalogueController, P4cController, FleetController, AuditLogController, SecurityLogController, LogsAdminController, NewDeviceController, ApiTokensController, AccessTransparencyController, AiWriteController, Design48PlcExternal9Controller,
CapacityController,
OpsLimitsController, 
      NotificationsController, NotificationPersonalController, FollowController, StatusUpdatesController, InsightsController, TemplatesController, ImportBatchesController, DocumentsController, DocumentsGridController, LibraryController, SnagsController,
TrainingModeController, DashboardController, DashboardSharesController, DashboardSettingsController, DashboardUserWidgetsController,  GoalsController, PmSchedulesController, DashboardOpsController, DashboardTargetPolicyController, SupportAccessController, DownloadLocksController,  UiPublicController, UiAssetsController, SecurityLocksController, DelayPeriodsController, WeightsController, TeamScopeMatchController,  GecolOrderWarningsController, DeriveRulesController, MailKindsController, MailPolicyController, ImportsSettingsController, KanbanController,  NavLayoutController, HistoricalWaiverController, SiteMasterController, SiteMasterColumnsController, CustomFieldsController, StructuralFreezeController,  UiIdentityController, LoginPageController, SettingsScreensController, AlertRulesController, EntityRelatedController, P4cController,  FleetController, AuditLogController, SecurityLogController, LogsAdminController, NewDeviceController, ApiTokensController,  AccessTransparencyController,
OpsLimitsController,
StartChecklistController,
      JobRegistryController, LinkFillsController, ...APPROVAL_ENGINE_CONTROLLERS, LinkDeriveController,
      WeeklyDraftController, 
LinkTriggersController, 
GuestAccessController,
      LegalHoldController,
      ApprovalLimitsController,
      PmoAllocationController, PmoAllocationSettingsController, PmoAllocationSimulationsController, PmoWorkforceController, PmoWorkforceSettingsController, PmoReprioritizationSettingsController, PmoInitiationResourceDraftsController,
      NotificationsController, NotificationPersonalController, FollowController, StatusUpdatesController, InsightsController, TemplatesController, ImportBatchesController, DocumentsController, DocumentsGridController, LibraryController, SnagsController,
TrainingModeController, DashboardController, DashboardSharesController, DashboardSettingsController, DashboardUserWidgetsController,  GoalsController, PmSchedulesController, DashboardOpsController, DashboardTargetPolicyController, SupportAccessController, DownloadLocksController,  UiPublicController, UiAssetsController, SecurityLocksController, DelayPeriodsController, WeightsController, TeamScopeMatchController,  GecolOrderWarningsController, DeriveRulesController, MailKindsController, MailPolicyController, ImportsSettingsController, KanbanController,  NavLayoutController, HistoricalWaiverController, SiteMasterController, SiteMasterColumnsController, CustomFieldsController, StructuralFreezeController,  UiIdentityController, LoginPageController, SettingsScreensController, AlertRulesController, EntityRelatedController, P4cController,  FleetController, AuditLogController, SecurityLogController, LogsAdminController, NewDeviceController, ApiTokensController,  AccessTransparencyController,
OpsLimitsController,
      JobRegistryController, LinkFillsController,
      WeeklyDraftController, LinkTriggersController,
GuestAccessController, ReportsController, CapacityController,
      ReportsController,
      CapacityController,
      PartialCreditController, // 0.15.269 progress standards
      SigninBlockController, // sign-in block (own line)
      DashboardFinanceController, // 0.15.206 (own line: the restricted financial summary)
      IssuesTrendController, // 0.15.869 (own line)
      ...PMO_RISK_CONTROLLERS, // PMO risk + predictive (pmo-area.providers)
      TaskChecklistController, // 0.15.887 (own line)
      TimeController, // 0.15.1452 (own line)
      WarehouseStockCardController, // 0.15.593 (own line)
      MediaController, // 0.15.292 (own line: the long lines above conflict on every merge)
      VoiceController, // 0.15.2520 (own line)
      MediaAnnotationsController, // 0.15.4266 (FT-13 proofing)
      MediaGeoController, // 0.15.539 (own line)
      DataQualityController, HubController, // 0.15.538 + engines-hub completion
      SnapshotWeekdayController, // 0.15.430 (own line)
      DashboardTabActivitiesController, // 0.15.1220 (own line)
      PortfoliosController, // 0.15.4253 (own line)
      DashboardSiteComplexityController, // 0.15.4682 (own line)
      StageTimesController, // 0.15.482 (own line)
      KnowledgeController, // 0.15.8603 (own line)
      ProgressRagController, // 0.15.432 (own line)
      PortfolioController, // 0.15.2003 (N-133, own line)
      ProjectsController, // 0.15.7226 (Multi Project, own line)
      RagThresholdsController, // 0.15.4918 (own line)
      ChangeLogController, // 0.15.433 (own line)
      OutboundController, // 0.15.475 (own line)
      GithubController, // FT-14 (4263: GitHub inbound, own line)
      GithubAdminController, // FT-14 (4263: GitHub inbound, own line)
      InboundAdminController, // 0.15.4084 (own line)
      ErpAdminController, // 0.15.9569 (own line)
      ErpOpsController, // 0.15.9569 (own line)
      ErpFeedController, // 0.15.9569 (own line)
      InboundReceiveController, // 0.15.4084 (own line)
      MarketplaceRequestsController, // 0.15.5073 (own line)
      ExternalSettingsController, ScimController, EsignController, SyncWebhookController, ReleasesController, // 4296 (own line)
      TeamsSettingsController, TeamsWebhookController, // teams (own line)
      ForecastMethodController, // 0.15.474 (own line)
      CurveSourceController, // 0.15.1190 (own line)
      ProgressCurveController, // 0.15.1190 (own line)
      ForecastWindowController, // 0.15.431 (own line)
      WarrantyDefaultMonthsController, // 0.15.1366 (own line)
SystemValuesController, // 0.15.2785 (own line)
      FieldFormsController, // 0.15.1496
      SystemValuesController, // 0.15.2785 (own line)
      ...PMO_BUNDLE_CONTROLLERS, // PMO bundles J-2/J-3/J-4/J-5, governance, rollout (pmo-area.providers)
      ScopedSettingsController, // 0.15.9152 (own line)
      SettingsEngineController, // 0.15.9640 (own line)
      PmoTypeController, // PMO-13 (own line)
      ...GIS_AREA_CONTROLLERS, // 2770 + 9635 + 12308 ISDP-08 (gis-area.providers)
      SchedulesController, // 0.15.2772 (own line)
      PasskeySettingController, PasskeyController, // S4
      WeatherController, // 0.15.2770 (own line)
            PasskeySettingController, PasskeyController, // S4
SystemValuesController, // 0.15.2785 (own line)
      SecurityPagesController, // 0.15.893 (own line: N-050 security settings role access)
      TemplateNoticeSettingsController,
      CspReportController, // SEC-3
      ClientErrorsController, // 9113 Report2 opportunity 5
      ApiPerfController, // 9612 server-side API performance measurement
      Perf57MeasureController, // PERF-05/PERF-07 measurement at scale + N+1 limits
      SettingsCoverageController, // Report2 F5/F6/F7 coverage UI (SQL doors #3420)
      DuplicateRowsSettingsController,
      ScenarioSettingsController, SiteApplicabilityController, // P1 (0052)
      PmoDemandSettingsController, PmoDemandsController, PmoFundingScenariosController, // PMO-02 (9612)
      PmoBusinessCaseSettingsController, PmoBusinessCasesController, Pmo14Controller, // business case/economics/PIR (11624)
      MailController, HealthController,
      ListCataloguesController,
      MasterImportController, TemplateMappingController,
      ContractorsController,
      CompanyScoreController,
      ...REPORTS_CONTROLLERS, // Report Center area (reports.providers)
      AdvancedOpsController, // 9120 GAP2-06..09
      PmoStageGatesController, // 0.15.9795 (PMO-03 stage gates)
      CompanyRecordsController, CompanyOnboardingController,
      PresenceController,
      SavedViewsController,
      LabelsController, // 0.15.620 (personal labels)
      RecordTemplatesController, // 0.15.621 (personal record templates)
      WikiController, // 0.15.4250 (FT-08 wiki)
      WikiSettingsController, // 0.15.8066 (FT-08 wiki settings)
      SearchController, SiteMergeController, // 0.15.17 (F4)
      EnginesController, // engine package H (own line)
      ExportsController, // 0.15.34: Master-format export
      ...PMO_EXPORTS_CONTROLLERS, // PMO-10: site PDF package + bulk export
      ExportDoorController, TemplateEnginesController, // 0.15.10900 engine unification G
      BoardPackController, // 0.15.11722 telecom compute + board pack (own line)
      ReportDesignerController, // C1-5 (10280): report layout designer settings panel
      PackVersionsController, // 10300 (C1-9): PMO pack versions and archive
      AbsencesController, ReassignmentController, // 0.15.54 (migration 0140): absences and the lead decisions (B12b)
      DailyPlanController, DailyPlanSettingsController, // 0.15.67 (migration 0149): My Work > Daily Plan (W7)
      StaffRegistryController, // 0.15.56 (0142): staff registry card, visibility, edit
      DataResetController, // 0.15.62 (0146): project data reset in Settings, two System Admins
      LibraryMenuController, // 0.15.70 (0151, W5): Library > Forms and Archive
      DataHubController, // 0.15.311 (0400): Data hub landing page
      FinanceHubController, // 0.15.361 (0406): Finance hub landing page
      FinanceBudgetController, // 0.15.673 (0673): budget and cost tracking
      EntityKindsController,
      LinkTypesController,
      FileSourcesController,
      ContractLifecycleController, // PMO-12 (9636): contract lifecycle
      PmoFinanceController, // 0.15.9613 (9613): PMO finance (funding, currencies, CapEx/OpEx, ledger reconciliation)
      FileLimitsController, // 0.15.2771 (own line)
      OnAirBoardController, // 0.15.896 (own line)
      DashboardFlowController,
      DashboardFlowSettingsController,
      SchedulesController, // 0.15.2772 (own line)
    ],
    providers: [
      ...DESIGN48_AUTOMATION_PROVIDERS, // ai-design48 automation wiring
      ...PERF_UI_PROVIDERS, // perf ui + ai-design48 mobile wiring (perf-ui.providers)
      Design48ConnectService, // ai-design48 connect wiring
      Design48DomainService, // ai-design48 domain wiring
      ...AI_PROVIDERS, MaskedFieldsService, // 1661/1843/9586 (own line)
      Design48FoundationService, // ai-design48 foundation wiring
      ...BI_PROVIDERS,
      ...PMO_REPORTS_PROVIDERS, // 0.15.9649 (own line)
      CustomWidgetsService, // 0.15.594 (own line)
      MailboxService, // 2200 (0.15.75, M5): the Mail section (own line)
      WarehouseLotsService, // 3822 (own line)
      CustomRegistersService,
      IntakeFormsService,
      PublicIntakeService,
      { provide: APP_CONFIG, useValue: config },
      DbService,
    DbCallService, SyslogService, LogHmacService, TwoFactorService, PasswordService, PasswordResetService, RateLimiter, SessionService, ApiTokenAuthService, UserStateService, StepUpService,
      InvitationsService, // 0091
      AccessService, AuthService, UsersRepo, MeService, NotifyAdminsService, MySessionsService, ProfileService, EmailChangesService, PhoneChangesService, UsersService, GroupsService,
KnowledgeBaseService,       DepartmentsService, MessagesService, ConnectAskService, ConnectAdvancedService, MeetingsService, ConnectMobileService, MobilePushService, AnnouncementsService, IdempotencyService, RegionsService, RolesService, PermissionsService, Design48Ask29Service,
      AssignmentsService, DelegationsService, SitesService, SiteLocksService, SiteDraftsService, TaskViewService, TaskDetailService, WorkflowEditorService, WorkflowService, ApprovalsService, MyWorkService, MyDayService, OverridesService, CalendarService, SlaService, IssueStoppedService, JobsService, RegistersService, RecycleBinService, RegisterColumnsService, StructureProposalsService, RegisterRulesService, TaskSourceRulesService, RegisterLinksService, SiteMergeService, MatrixService, EntityLocksService, WarehouseService, MaterialsFlowService, WarehouseConfigService, AsBuiltItemsService,
      NotificationsService, NotificationCenterService, NotificationPersonalService, ...ATTENDANCE_AREA_PROVIDERS, DocumentTextService, FollowService, StatusUpdatesService, InsightsService, ...PMO_FOUNDATION_PROVIDERS, TemplatesService, ImportService, ImportJobsService, UploadInterceptor, StorageService, DocumentsService, DocsGridService, LibraryService, ZipService, StorageJobsService, PushService, SnagsService, PmoWbsService, Wbs21Service,
TrainingModeService, DashboardService, DashboardSharesService, DashboardActivityService, DashboardSparklinesService, DashboardAlertsStripService, DashboardSettingsService, PortfolioInsightService, DashboardUserWidgetsService, GoalsService, PmSchedulesService, SiteMapService, ProjectStatusService, DelayPeriodsService, WeightsService, TeamScopeMatchService, GecolOrderWarningsService, DeriveRulesService, ReadyNotifyService, MailKindsService, MailPolicyService, ImportsSettingsService, KanbanService, NavLayoutService, HistoricalWaiverService, SiteMasterService, SiteMasterColumnsService, CustomFieldsService, StructuralFreezeService, UiIdentityService, ...CLIENT_SETUP_PROVIDERS, LoginPageService, SettingsScreensService, AlertRulesService, AutomationFlowsService, EntityRelatedService, EnginesCatalogueService, P4cService, FleetService, LogsService, SecurityLogService, JobRunsService, MailService, IntegrityService, DashboardExtrasService, DashboardOpsService, DashboardTargetPolicyService, SecurityLocksService, SupportAccessService, DownloadLocksService, NewDeviceService, ApiTokensService, AccessTransparencyService, SecurityPagesService, AiWriteService, Design48PlcExternal9Service,
CapacityService,
      DepartmentsService, MessagesService, AnnouncementsService, IdempotencyService, RegionsService, RolesService, PermissionsService,
      AssignmentsService, DelegationsService, SitesService, SiteLocksService, SiteDraftsService, TaskViewService, TaskDetailService, WorkflowEditorService, WorkflowService, ApprovalsService, MyWorkService, MyDayService, OverridesService, CalendarService, SlaService, IssueStoppedService, JobsService, RegistersService, RecycleBinService, RegisterColumnsService, StructureProposalsService, RegisterRulesService, TaskSourceRulesService, RegisterLinksService, SiteMergeService, MatrixService, EntityLocksService, WarehouseService, WarehouseConfigService, AsBuiltItemsService,
      NotificationsService, NotificationPersonalService, DocumentTextService, FollowService, StatusUpdatesService, InsightsService, TemplatesService, ImportService, ImportJobsService, UploadInterceptor, StorageService, DocumentsService, DocsGridService, LibraryService, ZipService, StorageJobsService, PushService, SnagsService,
TrainingModeService, DashboardService, DashboardSharesService, DashboardActivityService, DashboardSparklinesService, DashboardAlertsStripService, DashboardSettingsService, DashboardUserWidgetsService, GoalsService, PmSchedulesService, SiteMapService, ProjectStatusService, DelayPeriodsService, WeightsService, TeamScopeMatchService, GecolOrderWarningsService, DeriveRulesService, ReadyNotifyService, MailKindsService, MailPolicyService, ImportsSettingsService, KanbanService, NavLayoutService, HistoricalWaiverService, SiteMasterService, SiteMasterColumnsService, CustomFieldsService, StructuralFreezeService, UiIdentityService, LoginPageService, SettingsScreensService, AlertRulesService, EntityRelatedService, P4cService, FleetService, LogsService, SecurityLogService, JobRunsService, MailService, IntegrityService, DashboardExtrasService, DashboardOpsService, DashboardTargetPolicyService, SecurityLocksService, SupportAccessService, DownloadLocksService, NewDeviceService, ApiTokensService, AccessTransparencyService, SecurityPagesService,
OpsLimitsService, 
TrainingModeService, CapacityService, DashboardService, DashboardSharesService, DashboardActivityService, DashboardSparklinesService, DashboardAlertsStripService, DashboardSettingsService, DashboardUserWidgetsService, GoalsService, PmSchedulesService, SiteMapService, ProjectStatusService, DelayPeriodsService, WeightsService, TeamScopeMatchService, GecolOrderWarningsService, DeriveRulesService, MailKindsService, MailPolicyService, ImportsSettingsService, KanbanService, NavLayoutService, HistoricalWaiverService, SiteMasterService, SiteMasterColumnsService, CustomFieldsService, StructuralFreezeService, UiIdentityService, LoginPageService, SettingsScreensService, AlertRulesService, EntityRelatedService, P4cService, FleetService, LogsService, SecurityLogService, JobRunsService, MailService, IntegrityService, DashboardExtrasService, DashboardOpsService, DashboardTargetPolicyService, SecurityLocksService, SupportAccessService, DownloadLocksService, NewDeviceService, ApiTokensService, AccessTransparencyService, SecurityPagesService,
StartChecklistService,
      ...PMO_RISK_PROVIDERS, // PMO risk + predictive (pmo-area.providers)
      JobRegistryService, LinkFillsService, ...APPROVAL_ENGINE_PROVIDERS, LinkDeriveService,
      WeeklyDraftService, 
LinkTriggersService, 
GuestAccessService, PmoAllocationService, HealthChecks,
      LegalHoldService,
      DepartmentsService, MessagesService, AnnouncementsService, IdempotencyService, RegionsService, RolesService, PermissionsService,
      AssignmentsService, DelegationsService, SitesService, SiteLocksService, SiteDraftsService, TaskViewService, TaskDetailService, WorkflowEditorService, WorkflowService, ApprovalsService, MyWorkService, MyDayService, OverridesService, CalendarService, SlaService, IssueStoppedService, JobsService, RegistersService, RecycleBinService, RegisterColumnsService, StructureProposalsService, RegisterRulesService, TaskSourceRulesService, RegisterLinksService, SiteMergeService, MatrixService, EntityLocksService, WarehouseService, WarehouseConfigService, AsBuiltItemsService,
      NotificationsService, NotificationPersonalService, DocumentTextService, FollowService, StatusUpdatesService, InsightsService, TemplatesService, ImportService, ImportJobsService, UploadInterceptor, StorageService, DocumentsService, DocsGridService, LibraryService, ZipService, StorageJobsService, PushService, SnagsService,
TrainingModeService, DashboardService, DashboardSharesService, DashboardActivityService, DashboardSparklinesService,  DashboardAlertsStripService, DashboardSettingsService, DashboardUserWidgetsService, GoalsService, PmSchedulesService, SiteMapService,  ProjectStatusService, DelayPeriodsService, WeightsService, TeamScopeMatchService, GecolOrderWarningsService, DeriveRulesService,  MailKindsService, MailPolicyService, ImportsSettingsService, KanbanService, NavLayoutService, HistoricalWaiverService,  SiteMasterService, SiteMasterColumnsService, CustomFieldsService, StructuralFreezeService, UiIdentityService, LoginPageService,  SettingsScreensService, AlertRulesService, EntityRelatedService, P4cService, FleetService, LogsService,  SecurityLogService, JobRunsService, MailService, IntegrityService, DashboardExtrasService, DashboardOpsService,  DashboardTargetPolicyService, SecurityLocksService, SupportAccessService, DownloadLocksService, NewDeviceService, ApiTokensService,  AccessTransparencyService, SecurityPagesService,
OpsLimitsService,
      JobRegistryService, LinkFillsService,
       WeeklyDraftService,
LinkTriggersService,
GuestAccessServiceCapacityService, , ReportsService, ReportSchedulesService,
GuestAccessService,
      ReportsService, ReportSchedulesService, ReportDesignsService,
      CapacityService, HealthChecks,
      ReportsService, ReportSchedulesService,
      PartialCreditService, // 0.15.269 progress standards
      SigninBlockService, // sign-in block (own line)
      CodeIntegrityService, // code integrity fingerprint + immediate alert (9656, own line)
      TaskChecklistService, // 0.15.887 (own line)
      TimeService, // 0.15.1452 (own line)
      MediaExportService, // media export (own line)
      DashboardFinanceService, // 0.15.206 (own line)
      VoiceService, // 0.15.2520
      MediaService, // 0.15.292
      MediaAnnotationsService, // 0.15.4266
      GeoService, // 0.15.539 (own line)
      DataQualityService, HubService, // 0.15.538 + engines-hub completion
      SnapshotWeekdayService, // 0.15.430 (own line)
      DashboardTabActivitiesService, // 0.15.1220 (own line)
      PortfoliosService, // 0.15.4253 (own line)
      DashboardSiteComplexityService, // 0.15.4682 (own line)
      StageTimesService, // 0.15.482 (own line)
      KnowledgeService, // 0.15.8603 (own line)
      ProgressRagService, // 0.15.432 (own line)
      PortfolioService, ProjectsService, // 0.15.2003 (N-133, own line)
      RagThresholdsService, // 0.15.4918 (own line)
      ChangeLogService, // 0.15.433 (own line)
      OutboundService, // 0.15.475 (own line)
      GithubService, // FT-14 (4263: GitHub inbound, own line)
      InboundService, // 0.15.4084 (own line)
      ErpIntegrationService, // 0.15.9569 (own line)
      MarketplaceRequestsService, // 0.15.5073 (own line)
      ForecastMethodService, // 0.15.474 (own line)
      CurveSourceService, // 0.15.1190 (own line)
      ProgressCurveService, // 0.15.1190 (own line)
      ForecastWindowService, // 0.15.431 (own line)
      WarrantyDefaultMonthsService, // 0.15.1366 (own line)
SystemValuesService, // 0.15.2785 (own line)
      WeatherService, // 0.15.2770 (own line)
            PasskeyService, // S4
      SchedulesService, // 0.15.2772 (own line)
      FileLimitsService, // 0.15.2771 (own line)
      PasskeyService, // S4
      FieldFormsService, // 0.15.1496
      SystemValuesService, // 0.15.2785 (own line)
      ...PMO_BUNDLE_PROVIDERS, // PMO bundles J-2/J-3/J-4/J-5, governance, rollout (pmo-area.providers)
      ScopedSettingsService, // 0.15.9152 (own line)
      SettingsEngineService, // 0.15.9640 (own line)
      PmoTypeService, // PMO-13 (own line)
      ...GIS_AREA_PROVIDERS, // 2770 + 9635 + 12308 (gis-area.providers)
      SchedulesService, // 0.15.2772 (own line)
      FileLimitsService, // 0.15.2771 (own line)
      MeetingCarryService, // 0.15.6021 (own line)
      PasskeyService, // S4
      DuplicateRowsSettingsService,
      TemplateNoticeSettingsService,
      ScenarioService, // P1 (0052)
      PmoDemandService, // PMO-02 (9612)
      PmoBusinessCaseService, Pmo14Service, // business case/economics/PIR (11624)
      ListCataloguesService,
      // P8 mails (MailPort) go through P9's mail outbox
      { provide: MailPort, useClass: OutboxMail },
      { provide: UserMailPort, useExisting: MailService },
      MasterImportService, MappingService,
      ContractorsService,
      CompanyRecordsService, CompanyOnboardingService,
      ContractorPerformanceService,
      CompanyScoreService,
      ...REPORTS_PROVIDERS, // Report Center area (reports.providers)
      AdvancedOpsService, // 9120 GAP2-06..09
      PmoStageGatesService, // 0.15.9795 (PMO-03 stage gates)
      SavedViewsService, FilterCatalogService, AskService,
      LabelsService, // 0.15.620
      RecordTemplatesService, // 0.15.621
      WikiService, // 0.15.4250
      SearchService, // 0.15.17 (F4)
      MasterExportService, ExportSchedulesService, WeeklyPackService, PdfService, ExportDoorService, BoardPackService, ExportKindRegistry, ImportProfileRegistry, PackVersionsService, ReportDesignerService, // 0.15.10900 // dashboard item 7 (0.15.861) // 0.15.34
      EnginesService, // dashboard item 7 (0.15.861) // 0.15.34
      ...PMO_EXPORTS_PROVIDERS, // PMO-10 export kinds (10900)
      AbsencesService, ReassignmentService, // 0.15.54 (migration 0140)
      DailyPlanService, // 0.15.67 (migration 0149)
      StaffRegistryService, // 0.15.56 (0142)
      DataResetService, DataResetArchiveService, MaintenanceService, // 0.15.62 (0146)
      LibraryMenuService, // 0.15.70 (0151, W5)
      DataHubService, // 0.15.311 (0400)
      FinanceHubService, // 0.15.361 (0406)
      FinanceControlsService, // 0.15.1065 (GR-7)
      FinanceBudgetService, // 0.15.673 (0673)
      ContractLifecycleService, // PMO-12 (9636)
      PmoFinanceService, // 0.15.9613 (9613)
      DashboardCacheService, // short cache of the /dashboard figures (30 s, scope-keyed)
      ApiPerfService, // 9612 measurement buffer and flush
      Perf57MeasureService, // PERF-05/PERF-07 persisted measurement surface
      { provide: APP_GUARD, useClass: SessionGuard },
      { provide: APP_INTERCEPTOR, useClass: ApiPerfInterceptor }, // 9612 outermost: measures the whole request including its transaction
      { provide: APP_GUARD, useClass: LicenseModuleGuard }, // license module gate (9968): every PMO/Connect feature route is judged through the central route map; refuses only an enforced module missing from a signed license
      { provide: APP_INTERCEPTOR, useClass: DashboardCacheInvalidator }, // before TxInterceptor: clears the dashboard cache after a configuration write has committed
      { provide: APP_INTERCEPTOR, useClass: TxInterceptor },
      { provide: APP_INTERCEPTOR, useClass: ExportLockInterceptor }, // 0.15.190 (0290): after TxInterceptor, so the lock is read inside the request transaction
      { provide: APP_FILTER, useClass: ProblemFilter },
      EntityKindsService,
      LinkTypesService,
      FileSourcesService,
      ApprovalLimitsService,
      MaterialsFlowService,
      HealthChecks,
      DashboardFlowService,
      SchedulesService, // 0.15.2772 (own line)
      FileLimitsService, // 0.15.2771 (own line)
    ],
  })
  class AppModule {}
  return AppModule;
}
