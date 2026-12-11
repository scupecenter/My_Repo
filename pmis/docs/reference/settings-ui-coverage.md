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

### Registered with onSave (65)

AlertSettings.tsx, ApiTokens.tsx, ArchiveSettings.tsx, BiFeed.tsx, Calendar.tsx,
CapacitySettings.tsx, CommentThreadsSettings.tsx, CompanyDocumentTypes.tsx,
CompanyOnboardingItems.tsx, ContractorPerfThresholds.tsx, ContractorRules.tsx,
CurveSource.tsx, DailyPlanSettings.tsx, DashboardSettings.tsx, DataQuality.tsx,
DeriveRules.tsx, DisplaySettings.tsx, DocumentMarksSettings.tsx, EmailIn.tsx,
FieldFormsSettings.tsx, FileLimitsSettings.tsx, FlowSettings.tsx, ForecastMethod.tsx,
ForecastWindow.tsx, GecolOrderWarnings.tsx, GoalsSettings.tsx, GuestAccess.tsx,
HealthBands.tsx, Identity.tsx, Imports.tsx, InterfaceSettings.tsx, KanbanWip.tsx,
LinkFills.tsx, LoginPage.tsx, MailKinds.tsx, MailPolicy.tsx, MediaGeoSettings.tsx,
MediaSettings.tsx, MeetingCarrySettings.tsx, NewDeviceCode.tsx, Notifications.tsx,
OpsLimits.tsx, PartyTypeMap.tsx, Passkeys.tsx, PmSchedulesSettings.tsx,
ProgressRag.tsx, ReadyNotifyRules.tsx, SchedulesSettings.tsx, ScopeFlags.tsx,
SecurityLocks.tsx, SecurityPages.tsx, SigninBlock.tsx, SlaE2eBounds.tsx,
SlaRules.tsx, SnapshotSchedule.tsx, StaffVisibility.tsx, SupportAccess.tsx,
SystemValues.tsx, TaskSourceRules.tsx, TeamScopeMatch.tsx, TrainingMode.tsx,
ViewLog.tsx, WarrantyDefaultMonths.tsx, WeatherSettings.tsx, WikiPagesSettings.tsx.

### Registered without onSave — dirty-only (2)

ExpiryRadar.tsx, WarehouseLots.tsx — each saves through its own dialog or button,
never through the guard. The Settings save bar shows them as "cannot be saved from
here" instead of skipping them silently.

### Exempt — no guard needed (4)

SiteMasterColumns.tsx (row selector for a FormDialog),
RecycleBin.tsx (row selector for a FormDialog),
FinanceReadersPanel.tsx (the draft seeds a FormDialog, which guards its own typed input),
ScopedSettings.tsx (the edit state holds the row typed into a FormDialog, which guards
its own typed input; nothing else is drafted on the page).

All other Settings pages hold no local edit draft, so they need no registration.
