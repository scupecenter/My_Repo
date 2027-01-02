# Settings redesign: where each piece applies

Status of the redesign on every Settings tab. Updated with each Settings UI PR (v2 wave: S2-2, S2-3, S2-4, S2-5).

| Piece | Where | Status |
|---|---|---|
| Shared components (Toggle, SwitchRow, ChangedBadge, SettingRow, SaveModelNote) | all | S2-2 |
| Switch look for every setting checkbox | every tab except Security; table row pickers keep the square box | S2-2 |
| Changed badge and per-row reset | Screens, Alerts, Workflow, SLA, Registers, Documents, Data, Identity — on/off rows with a known default | S2-2 (Screens: all on/off rows; Alerts and the other tabs: switch rows, no badge where the default is server-side and not yet exposed to the web) |
| Declared save model on every converted section (saves instantly / saves with the Save button) | every converted section | S2-2 |
| Guard inventory: every Settings page that registers the unsaved-changes guard | see the inventory below | S2-2 |
| Toast action slot (Undo) | already on main: the toast carries one action button | S2-2 verified, no change needed |
| InfoBanner, label undo, change logging, stars, countdown confirm | outside Settings + high-risk dialogs | S2-3 |
| SaveBar (presentational) + change recorder | every Settings page | S2-3 (SaveBar), S2-4 (wiring) |
| Sidebar, start page, group pages, SaveBar wiring, default route becomes the start page | all | S2-4 |
| Confirmation choices (show confirmations, countdown length), saved on the server | Screens > Interface | S2-5 |
| Shipped-defaults endpoint GET /settings/defaults + central key registry | server + sidebar Changed dots | S2-5 |
| Countdown on high-risk dialogs | Data reset run, permanent user purge | S2-3 (CountdownConfirm), wired to the server preference in S2-5 |

## Explicitly not suitable

| Place | Reason |
|---|---|
| Security tab (staff visibility, retention, DLP, locks, limits, alerts, support, guests, new device, passkeys) | The redesign does not touch security settings or the sign-in mechanism. The frame opts out of the switch look. |
| Checkboxes inside table rows (row pickers, bulk select) | They select rows, they are not settings. They keep the square box. |
| Radio groups with two or more named options | A switch is on/off only. They stay radios. |
| Workflow editor canvas (Studio) | It is an editor with its own undo and publish step, not a list of settings. |
| Data reset and imports run buttons | They are actions, not settings. They get the countdown (high-risk) or a normal confirmation. |

## Guard inventory (must-have 6, live 2026-12-12)

Every Settings page that registers the unsaved-changes guard. Enforced by
`pages/settings/settingsGuardInventory.test.ts`: the test fails if a page registers or
unregisters without updating this table.

### Registered with onSave (111)
### Registered with onSave (112)
### Registered with onSave (109)

AlertSettings.tsx, ApiTokens.tsx, ArchiveSettings.tsx, BiFeed.tsx, Calendar.tsx,
CapacitySettings.tsx, CommentThreadsSettings.tsx, ContractorPerfThresholds.tsx, ContractorRules.tsx,
DailyPlanSettings.tsx, DashboardSettings.tsx, DataQuality.tsx,
DeriveRules.tsx, DisplaySettings.tsx, DocumentMarksSettings.tsx, EmailIn.tsx, EnginesSettings.tsx,
FieldFormsSettings.tsx, FileLimitsSettings.tsx, FlowSettings.tsx, GecolOrderWarnings.tsx, GoalsSettings.tsx, GuestAccess.tsx,
HealthBands.tsx, Identity.tsx, Imports.tsx, IntegrationFramework.tsx, InterfaceSettings.tsx, KanbanWip.tsx, KnowledgeBaseSettings.tsx,
LinkFills.tsx, LoginPage.tsx, MailKinds.tsx, MailPolicy.tsx, MediaGeoSettings.tsx,
MediaSettings.tsx, MeetingCarrySettings.tsx, NewDeviceCode.tsx, Notifications.tsx,
OpsLimits.tsx, PartyTypeMap.tsx, Passkeys.tsx, PmSchedulesSettings.tsx,
ReadyNotifyRules.tsx, SchedulesSettings.tsx, ScopeFlags.tsx,
EmailChannelSettings.tsx, SecurityLocks.tsx, SecurityPages.tsx, SigninBlock.tsx, SiteHealthWeights.tsx, SlaE2eBounds.tsx, SsoSettings.tsx,
SlaRules.tsx, StaffVisibility.tsx, SupportAccess.tsx,SystemValues.tsx, TaskSourceRules.tsx, TeamScopeMatch.tsx, TrainingMode.tsx,
StateKindColours.tsx, ViewLog.tsx, WarrantyDefaultMonths.tsx, WeatherSettings.tsx, WikiPagesSettings.tsx,
AiSettings.tsx, ApprovalLimits.tsx, CompanyScoreSettings.tsx, ConnectMobileSettings.tsx, DataHubSettings.tsx, DuplicateRows.tsx, FieldPwaSettings.tsx, FinanceHubSettings.tsx, MapSettings.tsx, MaskedFields.tsx, MultiProjectSettings.tsx, PmoAdvancedSettings.tsx, PmoAllocationSettings.tsx, PmoExportSettings.tsx, PmoIntegrationSettings.tsx, PmoMetricsSettings.tsx, PmoReportsSettings.tsx, PmoRiskSettings.tsx, PmoType.tsx, PortfolioSettings.tsx, RegistryKeyCards.tsx, ReportCatalogueSettings.tsx, Retention.tsx, StructurePolicyCard.tsx, ChannelsSettings.tsx, ConnectAdvancedSettings.tsx, ConnectAskSettings.tsx, ConnectChannelThreadsSettings.tsx, ConnectDraftsSettings.tsx, ConnectExternalSettings.tsx, ConnectLinkPreviewsSettings.tsx, ConnectPinsSettings.tsx, ConnectPresenceSettings.tsx, ConnectSearchSettings.tsx, MeetingsSettings.tsx, MessagingSettings.tsx, ReactionsSettings.tsx, StageGatesSettings.tsx, AskSettings.tsx, ReportCalendarPanel.tsx, PmoBenefitsSettings.tsx, ClientSetup.tsx, MilestoneWeightSuggestionSettings.tsx, CompanyCodeList.tsx, DashSwitchSettings.tsx,
RagSettingsShell.tsx, VersionedSelectSetting.tsx, GlobalSettings.tsx, LinkPolicies.tsx,
Ownership.tsx (shared shells registering the guard
SecurityLocks.tsx, SecurityPages.tsx, SigninBlock.tsx, SiteSignSettings.tsx, SlaE2eBounds.tsx,
SlaRules.tsx, StaffVisibility.tsx, SupportAccess.tsx,
SystemValues.tsx, TaskSourceRules.tsx, TeamScopeMatch.tsx, TrainingMode.tsx,
ViewLog.tsx, WarrantyDefaultMonths.tsx, WeatherSettings.tsx, WikiPagesSettings.tsx,
AiSettings.tsx, ApprovalLimits.tsx, CompanyScoreSettings.tsx, ConnectMobileSettings.tsx, DataHubSettings.tsx, DuplicateRows.tsx, FieldPwaSettings.tsx, FinanceHubSettings.tsx, MapSettings.tsx, MaskedFields.tsx, MultiProjectSettings.tsx, PmoAdvancedSettings.tsx, PmoAllocationSettings.tsx, PmoExportSettings.tsx, PmoIntegrationSettings.tsx, PmoMetricsSettings.tsx, PmoReportsSettings.tsx, PmoRiskSettings.tsx, PmoType.tsx, PoReceiptCheckSettings.tsx, PortfolioSettings.tsx, RegistryKeyCards.tsx, ReportCatalogueSettings.tsx, Retention.tsx, StructurePolicyCard.tsx, ChannelsSettings.tsx, ConnectAdvancedSettings.tsx, ConnectAskSettings.tsx, ConnectChannelThreadsSettings.tsx, ConnectDraftsSettings.tsx, ConnectExternalSettings.tsx, ConnectLinkPreviewsSettings.tsx, ConnectPinsSettings.tsx, ConnectPresenceSettings.tsx, ConnectSearchSettings.tsx, MeetingsSettings.tsx, MessagingSettings.tsx, ReactionsSettings.tsx, StageGatesSettings.tsx, AskSettings.tsx, ReportCalendarPanel.tsx, PmoBenefitsSettings.tsx, ClientSetup.tsx, MilestoneWeightSuggestionSettings.tsx, CompanyCodeList.tsx, DashSwitchSettings.tsx,
RagSettingsShell.tsx, VersionedSelectSetting.tsx (shared shells registering the guard
for the pages that use them).

### Registered without onSave — dirty-only (14)

AiWriteSettings.tsx, AttendanceSettings.tsx, ExpiryRadar.tsx, WarehouseLots.tsx, ApiPerfSettings.tsx,
ClientErrorSettings.tsx, SystemHealth.tsx, SettingsCoverage.tsx, ClientSetupChecklist.tsx,
ClientSetupMigrationImport.tsx, Identities.tsx, Templates.tsx, Mapping.tsx — each saves through its own dialog or button,
RagSettingsShell.tsx, VersionedSelectSetting.tsx, AutomationCentre.tsx (shared shells registering the guard
for the pages that use them).

### Registered without onSave — dirty-only (13)

AiWriteSettings.tsx, AttendanceSettings.tsx, ExpiryRadar.tsx, WarehouseLots.tsx, ApiPerfSettings.tsx,
ClientErrorSettings.tsx, SystemHealth.tsx, SettingsCoverage.tsx, ClientSetupChecklist.tsx,
ClientSetupMigrationImport.tsx, ApprovalEngineSettings.tsx, Day0Blueprints.tsx, ExternalIntegrations.tsx — each saves through its own dialog or button,
never through the guard. The Settings save bar shows them as "cannot be saved from
here" instead of skipping them silently.

### Exempt — no guard needed (8)

SiteMasterColumns.tsx (row selector for a FormDialog),
RecycleBin.tsx (row selector for a FormDialog),
FinanceReadersPanel.tsx (the draft seeds a FormDialog, which guards its own typed input),
ScopedSettings.tsx (the edit state holds the row typed into a FormDialog, which guards
its own typed input; nothing else is drafted on the page),
EntityKindsSettings.tsx, FileSourcesSettings.tsx, LinkTypesSettings.tsx and
SettingsRegistry.tsx (the edit state holds the row typed into a FormDialog, which
guards its own typed input).

All other Settings pages hold no local edit draft, so they need no registration.

## Phase 5 — S2-3: label undo, banners, countdown confirm

Shared components added by S2-3 (all live under `pmis/apps/web/src/`):

| Piece | What it is |
|---|---|
| `components/InfoBanner.tsx` | The one notice banner (notice / warning tones, inline or card). Used on Profile (the admin-owned-fields note) and Reconciliation (the approve-directly warning), with the same text as before. |
| `components/CountdownConfirm.tsx` | Confirmation with a countdown before OK becomes available (default 5 seconds, max 30). Reads `show_confirmations` / `confirm_countdown` from `lib/confirmPrefs.ts`. |
| `components/SaveBar.tsx` | The presentational save bar (pending changes, Save with reason, Discard). Its wiring (`SettingsSaveBar`) lands in S2-4. |
| `lib/controlChanges.ts` | The change recorder: records `PendingChange` items (from `SaveBar`) for the save bar and the stars. |
| `lib/settingsStars.ts` | The sidebar Changed dots: which settings areas hold unsaved changes. |
| `lib/confirmPrefs.ts` | Reads `savedAppearance().show_confirmations` / `confirm_countdown` with a browser fallback (`pmis.showConfirmations` / `pmis.confirmCountdown`, default 5, max 30). The server values arrive with S2-5 (`GET /settings/defaults`); until then the local fallback is the source of truth. |

Label undo: ticking or unticking a label in `LabelPicker` toasts what happened with an Undo action that does the opposite change on the same record. Label undo is on Profile and Reconciliation only (the two pages that render `LabelPicker`); the Toast action slot already exists on main, so no Toast change was needed. `appearance.ts` gains `show_confirmations` / `confirm_countdown` (server preference keys, defaults `on` / `5`).

## S2-4 — layout, save bar, PMO group

- The Settings home page (welcome, goals, stars, attention, recent) is the index route; "All settings" stays at `/admin/settings/all`.
- Groups: core (workflow, sla, registers, documents), experience (screens, alerts, mail, connect), administration (client-setup, data, access, identity, security, ai), pmo (the pmo tab: overview, export, allocation, reports, advanced).
- The save bar (`SettingsSaveBar`) lists every dirty Settings page and saves through each page's own `onSave`. The two dirty-only pages above (ExpiryRadar, WarehouseLots) are shown as "cannot be saved from here". The Security tab keeps its own controls and never gets the bar.
- Every Settings page's Save button carries `data-sui-save`, hidden while the save bar is on screen (CSS rule in `styles/settingsUi.css`).
- The star toggle (`settings-star`) on every section stores the starred sections in the person's server draft `form.viewpref.settings-stars` (max 12).

- `ApiPerfSettings.tsx` — registered without onSave (dirty-only; saves through its own dialog/button).

- `ApprovalEngineSettings.tsx` — registered without onSave (dirty-only; saves through its own dialog/button).
- `UpdaterRemote.tsx` — registered without onSave (dirty-only; saves through its own test-then-save buttons).

- `ClientErrorSettings.tsx` — registered without onSave (dirty-only; saves through its own dialog/button).

- `SystemHealth.tsx` — registered without onSave (dirty-only; saves through its own dialog/button).

- `SettingsCoverage.tsx` — registered without onSave (dirty-only; saves through its own dialog/button).
