# API reference

Generated from `contracts/openapi.yaml` by `tools/docs/gen-docs.py`. Do not edit by hand; run the script.

1083 operations. Base path as in the contract `servers` entry. Full request and response shapes are in the contract.


## Fleet

| Method | Path | Operation | Summary |
|---|---|---|---|
| POST | `/field-trips/escalate` | escalateFieldTrip | Escalate a waiting field trip request one level up (0.15.803) |
| GET | `/field-trips/status` | getFieldTripStatus | The plan-row request dots of one site (0.15.803) |

## absences

| Method | Path | Operation | Summary |
|---|---|---|---|
| GET | `/absences` | listAbsences | Absence records |
| POST | `/absences` | createAbsence | Record an absence (informational; nothing moves automatically) |
| GET | `/absences/{absence_id}` | getAbsence | One absence |
| PATCH | `/absences/{absence_id}` | updateAbsence | Change dates, kind or note |
| DELETE | `/absences/{absence_id}` | deleteAbsence | Remove an absence record (audited) |

## announcements

| Method | Path | Operation | Summary |
|---|---|---|---|
| GET | `/announcements` | listAnnouncements | Announcements I sent (a System Admin sees all), newest first, with answer counts |
| POST | `/announcements` | sendAnnouncement | Send an announcement (System Admin, or a delegation of announcements.create) |
| GET | `/announcements/{announcement_id}` | getAnnouncement | One announcement with its audience and counts (sender or System Admin; a recipient gets the text only) |
| POST | `/announcements/{announcement_id}/respond` | respondToAnnouncement | Answer an announcement addressed to me (once) |
| GET | `/announcements/{announcement_id}/responses` | listAnnouncementResponses | Every recipient with their answer (sender or System Admin) |
| GET | `/announcements/{announcement_id}/responses/export` | exportAnnouncementResponses | All answers as a CSV file that opens in Excel (UTF-8 with BOM); audited |
| GET | `/me/announcements/pending` | listMyPendingAnnouncements | Announcements I have not answered yet, oldest first (the web app shows them as a blocking pop-up) |

## approvals

| Method | Path | Operation | Summary |
|---|---|---|---|
| POST | `/approval-quorum/evaluate` | evaluateApprovalQuorum | Evaluate approval quorum state (GAP2-06) |
| POST | `/approval-quorum/policies` | saveApprovalQuorumPolicy | Save an N-of-M approval quorum policy (GAP2-06) |
| POST | `/approval-quorum/votes` | castApprovalQuorumVote | Cast an append-only approval quorum vote (GAP2-06) |
| GET | `/approvals` | listApprovals | Approvals inbox (items where I can act at review or approve level) |
| POST | `/approvals/bulk` | bulkApprovals | Pass or approve many tasks at once (one step-up) (step-up) |

## as-built

| Method | Path | Operation | Summary |
|---|---|---|---|
| GET | `/as-built/items` | listAsBuiltItems | The As-Built item list (CW quantities and TE items) |
| POST | `/as-built/items` | createAsBuiltItem | Add an item (System Admin, or a delegate of `fields.edit`) |
| GET | `/as-built/items/{item_id}` | getAsBuiltItem | One item |
| PATCH | `/as-built/items/{item_id}` | updateAsBuiltItem | Rename, edit, relink or deactivate (never deleted) |

## assignments

| Method | Path | Operation | Summary |
|---|---|---|---|
| GET | `/assignments` | listAssignments | Assignment rows (by-role view) |
| POST | `/assignments/bulk-assign` | bulkAssign | Assign one role to many people, or many roles to one person (step-up) |
| POST | `/assignments/bulk-end` | bulkEndAssignments | Remove (end) assignment rows (step-up) |
| POST | `/assignments/bulk-update` | bulkUpdateAssignments | Edit level, regions, modules, profiles or dates of many rows (step-up) |
| POST | `/assignments/copy` | copyAssignments | Copy the active rows of one person to others (add or replace) (step-up) |
| GET | `/assignments/unknown-modules` | listUnknownAssignmentModules | Module keys of current assignments that name no module (read only) |
| GET | `/users/{user_id}/assignments` | listUserAssignments | Assignment rows of one person (by-person view) |

## audit

| Method | Path | Operation | Summary |
|---|---|---|---|
| GET | `/audit-log` | listAuditLog | Read the Audit Log (append-only; no write endpoint exists) |
| POST | `/audit-log/exports` | exportAuditLog | Export the filtered Audit Log as CSV (job; the export is itself audited) |
| GET | `/audit-log/exports/{export_id}/download` | downloadAuditLogExport | Download a finished Audit Log export (CSV, UTF-8 with BOM; only the person who started it; audited) |
| GET | `/audit-log/field-changes` | listFieldChanges | Field-level change log (one row per changed field of an audit row; append-only) |
| GET | `/audit-log/field-history` | getFieldHistory | History of one field of one record, newest first (at most 200 changes) |
| GET | `/audit-log/integrity` | getAuditLogIntegrity | Verify the hash chain of the Audit Log (System Admins only) |
| GET | `/reports/activity` | getActivityReport | Monthly activity report (per-user counts and the sensitive changes of the month; JSON, or the xlsx workbook) |

## auth

| Method | Path | Operation | Summary |
|---|---|---|---|
| POST | `/auth/break-glass` | breakGlassLogin | Break-glass local admin sign-in (internal network only) |
| GET | `/auth/callback` | authCallback | OIDC redirect URI (server side) |
| POST | `/auth/employee-id` | linkEmployeeId | Link the 4-digit employee ID (once, first sign-in) |
| POST | `/auth/local/2fa` | localTwoFactor | Second step of sign-in - the code from the authenticator app (or one recovery code) |
| POST | `/auth/local/2fa/device-code` | localDeviceCode | Second step of a sign-in from a new browser - the 6-digit code mailed to the account (0.15.192) |
| POST | `/auth/local/2fa/enrol/confirm` | confirmTwoFactorEnrolment | Enrolment step 2 - confirm with a valid code; get the recovery codes |
| POST | `/auth/local/2fa/enrol/start` | startTwoFactorEnrolment | Enrolment step 1 - a new secret for the QR code |
| POST | `/auth/local/2fa/passkey` | localPasskeySignIn | Second step with a passkey instead of the authenticator code (0.15.194) |
| POST | `/auth/local/2fa/passkey/options` | localPasskeyOptions | The passkey challenge for the pending two-step sign-in (0.15.194) |
| POST | `/auth/local/2fa/recovery-codes` | regenerateRecoveryCodes | New recovery codes (needs a valid TOTP code) |
| POST | `/auth/local/login` | localLogin | Sign in with an identifier and a password (local account, ADR 0012) |
| POST | `/auth/local/password` | changeOwnPassword | Change my password (required after a temporary password) |
| POST | `/auth/local/password-reset/confirm` | confirmPasswordReset | Set a new password with the link from the mail (migration 0162) |
| POST | `/auth/local/password-reset/request` | requestPasswordReset | Ask for a password-reset link by email (migration 0162) |
| POST | `/auth/local/step-up` | localStepUp | Step-up for a local session (re-enter the password) |
| GET | `/auth/login` | authLogin | Start the Entra ID sign-in (redirect), optionally from an identifier |
| POST | `/auth/logout` | logout | End the session |
| GET | `/auth/session` | getSession | Current session state and CSRF token |
| GET | `/auth/step-up` | startStepUp | Start a step-up re-authentication (redirect) |
| GET | `/auth/step-up/callback` | stepUpCallback | Step-up redirect URI (server side) |
| POST | `/csp-report` | reportCspViolation | Where browsers report Content-Security-Policy violations (SEC-3) |

## calendar

| Method | Path | Operation | Summary |
|---|---|---|---|
| GET | `/settings/calendar-confirmation` | getCalendarConfirmation | Is the official calendar confirmed, by whom and when (Q440) |
| PUT | `/settings/calendar-confirmation` | setCalendarConfirmation | Confirm or unconfirm the official calendar (reason, If-Match, audited) |
| GET | `/settings/calendar/engine` | getCalendarEngine | Is the shared calendar engine on (ENG-28) |
| PUT | `/settings/calendar/engine` | setCalendarEngine | Switch the shared calendar engine on or off (reason, If-Match, audited) |
| GET | `/settings/calendar/reminder-days` | getCalendarReminderDays | Days before a tentative holiday that the daily job reminds (B-025) |
| PUT | `/settings/calendar/reminder-days` | setCalendarReminderDays | Set the tentative-holiday reminder days (reason, audited) |
| GET | `/settings/holidays` | listHolidays | Holidays with the reminder summary |
| POST | `/settings/holidays` | createHoliday | Add a holiday (System Admin or delegate) |
| POST | `/settings/holidays/import` | importHolidays | Upload the TPL-HOLIDAYS template (applied at once) |
| PATCH | `/settings/holidays/{holiday_id}` | updateHoliday | Edit a holiday |
| DELETE | `/settings/holidays/{holiday_id}` | deleteHoliday | Delete a holiday (audited; recalculates open tasks) (step-up) |
| POST | `/settings/holidays/{holiday_id}/confirm` | confirmHoliday | Confirm a tentative date on the official announcement |
| PUT | `/settings/weekend-days` | setWeekendDays | Set the weekend days of a calendar (default Friday and Saturday) (step-up) |

## custom-fields

| Method | Path | Operation | Summary |
|---|---|---|---|
| GET | `/custom-fields` | listCustomFields | Custom field definitions |
| POST | `/custom-fields` | createCustomField | Add a field to a site, task, milestone, gate or register (step-up) |
| GET | `/custom-fields/{field_id}` | getCustomField | One field |
| PATCH | `/custom-fields/{field_id}` | updateCustomField | Edit or deactivate (never deleted) (step-up) |

## daily-plan

| Method | Path | Operation | Summary |
|---|---|---|---|
| GET | `/daily-plans` | getDailyPlans | The plans of one day (one per region the caller sees) |
| GET | `/daily-plans/export` | exportDailyPlans | Export Daily Progress and Tomorrow Plan as Excel |
| POST | `/daily-plans/import` | importDailyPlan | Upload the TPL-DAILY-PLAN template (applied at once, all or nothing) |
| GET | `/daily-plans/needs-action` | dailyPlanNeedsAction | The Create-plan candidates of a region (every site that needs action) |
| POST | `/daily-plans/{date}/regions/{region_id}/claim` | claimDailyPlan | Claim the review of a plan day (0.15.410) |
| DELETE | `/daily-plans/{date}/regions/{region_id}/claim` | releaseDailyPlan | Release a claimed plan day (0.15.410) |
| GET | `/daily-plans/{date}/regions/{region_id}/history` | getDailyPlanHistory | History of one plan day (0.15.410) |
| POST | `/daily-plans/{date}/regions/{region_id}/lock` | lockDailyPlan | Lock the day (L2) |
| POST | `/daily-plans/{date}/regions/{region_id}/sites` | addDailyPlanSite | Add a site to the plan by hand (or bring back a removed one) |
| PATCH | `/daily-plans/{date}/regions/{region_id}/sites/{site_id}` | saveDailyPlanRow | Change a row (manual values over the auto-filled columns, Reason, Remark) |
| DELETE | `/daily-plans/{date}/regions/{region_id}/sites/{site_id}` | removeDailyPlanSite | Remove a site from the plan |
| GET | `/daily-plans/{date}/regions/{region_id}/triage` | getDailyPlanTriage | Claim and triage state of a plan day (0.15.410) |
| POST | `/daily-plans/{date}/regions/{region_id}/triage` | triageDailyPlan | Accept or defer a plan day, with a note (0.15.410) |
| POST | `/daily-plans/{date}/regions/{region_id}/unlock` | unlockDailyPlan | Reopen a locked day (admin override) (step-up) |

## dashboard

| Method | Path | Operation | Summary |
|---|---|---|---|
| GET | `/dashboard` | getDashboard | The main dashboard, limited to the caller's regions and modules (0.7.2) |
| GET | `/dashboard/activity-calendar` | getDashboardActivityCalendar | Deliveries, approvals and issues per day of the last 12 months (0.15.803) |
| GET | `/dashboard/alerts-strip` | getDashboardAlertsStrip | The alerts strip of the dashboard, expiries, failed jobs and link health (0.15.1070) |
| GET | `/dashboard/by-region` | getKpiByRegion | Progress by region |
| GET | `/dashboard/custom-widgets/{code}` | getCustomWidget | The value of one custom metric widget (0.15.594) |
| GET | `/dashboard/delay-attribution` | getDelayAttribution | Delay attribution by responsible party (weight set `delay_attribution`) |
| GET | `/dashboard/export` | exportDashboard | Export exactly the current dashboard view as an Excel workbook (0.11.0) or a CSV file |
| GET | `/dashboard/extras` | getDashboardExtras | The F13 sections of the dashboard in one read (0.15.18) |
| GET | `/dashboard/final-closure` | getFinalClosureKpi | Final Closure KPI: sites closed, % closed, pending CW FAC and TE FAC with age |
| GET | `/dashboard/flow` | getDashboardFlow | Dated Flow metrics (0.15.1379) |
| GET | `/dashboard/health-index` | getHealthIndex | Project health index (weight set `health_index`) |
| GET | `/dashboard/issues-trend` | getIssuesTrend | Issues opened against closed per week (0.15.869) |
| GET | `/dashboard/milestone-pipeline` | getMilestonePipeline | Milestone pipeline (counts per milestone, active workflow version per site) |
| GET | `/dashboard/on-air-board` | getOnAirBoard | The On-Air board of the regions (0.15.896) |
| GET | `/dashboard/ops` | getDashboardOps | The follow-up sections of the dashboard (0.15.106) |
| PUT | `/dashboard/pipeline-variant` | setDashboardPipelineVariant | Choose the pipeline style of the dashboard (0.12.7, Q116) |
| GET | `/dashboard/progress-curve` | getProgressCurve | The progress curve computed from task data (0.15.1190) |
| GET | `/dashboard/share-links` | listDashboardShareLinks | 0.15.402 (0561). My dashboard share links (a System Admin sees all). |
| POST | `/dashboard/share-links` | createDashboardShareLink | 0.15.402 (0561). Create a share link to a dashboard query. Requires dashboard.view; reason; audited as dashboard_share_created. The link grants nothing by itself: the opener needs a session and sees their own data. |
| POST | `/dashboard/share-links/{id}/revoke` | revokeDashboardShareLink | 0.15.402 (0561). Revoke a share link (the creator or a System Admin; reason; audited as dashboard_share_revoked). Opening a revoked link answers 410 gone. |
| GET | `/dashboard/shared/{token}` | resolveDashboardShare | 0.15.402 (0561). Open a share link: the envelope (label + dashboard query) for the shared read-only view. Counts and audits the open (dashboard_share_opened); a refused open (expired or revoked) is audited as dashboard_share_refused and answers 410 gone. |
| GET | `/dashboard/site-map` | getDashboardSiteMap | The sites of the dashboard map (OV-12, SC-10; 0.14.5) |
| GET | `/dashboard/sparklines` | getDashboardSparklines | The last 12 weekly points of progress, whole project and per region (0.15.804) |
| GET | `/dashboard/warehouse-stock` | getDashboardWarehouseStock | Warehouse stock per item group, received, issued, returned, on hand (0.15.593) |
| GET | `/goals/progress` | getGoalsProgress | Progress of every active goal (0.15.160) |
| GET | `/me/dashboard-layout` | getMyDashboardLayouts | The caller's own dashboard card layouts (0.15.585) |
| PUT | `/me/dashboard-layout/{tab}` | saveMyDashboardLayout | Arrange and hide the cards of one dashboard tab for the caller (0.15.585) |
| DELETE | `/me/dashboard-layout/{tab}` | resetMyDashboardLayout | Back to the global layout of one tab (0.15.585) |
| GET | `/me/dashboard-templates` | getMyDashboardTemplates | The caller's dashboard layout templates (0.15.585) |
| POST | `/me/dashboard-templates` | saveMyDashboardTemplate | Save the caller's layouts as a named template (0.15.585) |
| DELETE | `/me/dashboard-templates/{template_id}` | deleteMyDashboardTemplate | Delete a dashboard template of the caller (0.15.585) |
| POST | `/me/dashboard-templates/{template_id}/apply` | applyMyDashboardTemplate | Apply a template to the caller's dashboard (0.15.585) |
| GET | `/tasks/{task_id}/delay-periods` | listTaskDelayPeriods | The delay attribution periods of a task (0.11.0, Q122) |
| POST | `/tasks/{task_id}/delay-periods` | addTaskDelayPeriod | Propose a delay attribution period on a task (0.11.0, Q122; a proposal since 0.12.7, Q182) |
| POST | `/tasks/{task_id}/delay-periods/{period_id}/decision` | decideTaskDelayPeriod | Approve or reject a proposed delay period (0.12.7, Q182, Q184) |
| POST | `/tasks/{task_id}/delay-periods/{period_id}/void` | voidTaskDelayPeriod | Void a delay attribution period, with a reason (0.11.0, Q122) |
| GET | `/weather/forecast` | getWeatherForecast | The cached forecast per site (0.15.2770) |

## delegations

| Method | Path | Operation | Summary |
|---|---|---|---|
| GET | `/delegations` | listDelegations | Delegations (timeline) |
| POST | `/delegations` | createDelegation | Delegate full or partial admin rights (System Admin only, never by a delegate) (step-up) |
| POST | `/delegations/{delegation_id}/revoke` | revokeDelegation | Revoke a delegation (step-up) |
| GET | `/support-access` | listSupportAccess | The support grants, newest first, with their state (System Admin only) (0.15.191) |
| POST | `/support-access` | grantSupportAccess | Give a user a few write rights for a limited time (System Admin, step-up, reason, rate limited) (0.15.191) (step-up) |
| POST | `/support-access/revoke-all` | revokeAllSupportAccess | End every support grant still in force (System Admin, step-up, reason) (0.15.191) (step-up) |
| POST | `/support-access/{delegation_id}/revoke` | revokeSupportAccess | End one support grant now (System Admin, step-up, reason) (0.15.191) (step-up) |

## departments

| Method | Path | Operation | Summary |
|---|---|---|---|
| GET | `/departments` | listDepartments | Departments (any signed-in user; inactive ones only with include_inactive and admin.users view) |
| POST | `/departments` | createDepartment | Create a department |
| PATCH | `/departments/{department_id}` | updateDepartment | Rename, recode or (de)activate a department |

## document-library

| Method | Path | Operation | Summary |
|---|---|---|---|
| GET | `/document-library` | listDocumentTypes | Document Library definitions |
| POST | `/document-library` | createDocumentType | Define a document (saved as a draft until published) |
| GET | `/document-library/{doc_type_id}` | getDocumentType | One definition |
| PATCH | `/document-library/{doc_type_id}` | updateDocumentType | Edit or deactivate (never deleted) |
| GET | `/document-library/{doc_type_id}/blank-form` | downloadBlankForm | Download the blank form of a document (audited) |
| POST | `/document-library/{doc_type_id}/blank-form` | uploadBlankForm | Upload the optional blank form to download |
| POST | `/document-library/{doc_type_id}/delete` | deleteDocumentType | System Admin. Hard delete when no file was ever uploaded, otherwise deactivation (0097) |
| POST | `/document-library/{doc_type_id}/publish` | publishDocumentType | Publish: new tasks only, or open tasks too (ADR 0007 §4) (step-up) |
| GET | `/document-library/{doc_type_id}/versions` | listDocumentTypeVersions | Published versions of a definition (newest first), with the reason and the publish scope |

## documents

| Method | Path | Operation | Summary |
|---|---|---|---|
| GET | `/admin/document-search-index` | getDocumentSearchIndex | Status of the document contents search index (System Admin) |
| PUT | `/admin/document-search-index/ocr-enabled` | setDocumentSearchOcrEnabled | Switch OCR of scanned documents on or off (System Admin) |
| POST | `/document-overrides/{override_id}/revert` | revertSiteDocumentOverride | End a not-required override (0097) |
| POST | `/document-review/compare` | compareDocumentVersions | Compare document versions / redline (GAP2-08) |
| GET | `/document-review/files/{file_id}/stamps` | listDocumentReviewStamps | List document review stamps for a file (GAP2-08) |
| POST | `/document-review/stamps` | stampDocumentReview | Add a multi-reviewer document stamp (GAP2-08) |
| GET | `/documents` | listDocuments | Files of the document slots (the site Documents tab, and the cross-site list) |
| GET | `/documents/grid` | getDocumentsGrid | Excel-like grid, sites in rows and document types in columns, one status per cell (0097) |
| GET | `/documents/grid/view` | getDocumentsGridView | The caller's saved grid columns |
| PUT | `/documents/grid/view` | saveDocumentsGridView | Save the caller's grid columns (personal, never shared) |
| POST | `/exports/zip` | startZipExport | Bulk zip of documents, as a background job |
| GET | `/exports/zip/{export_id}/download` | downloadZipExport | Download a finished zip (audited before streaming) |
| POST | `/files/{file_id}/move` | moveDocumentFile | Move a misplaced file (all its versions) to another slot of the same site (0097) |
| GET | `/photo-slots/daily-plan` | listDailyPlanPhotos | The photos of the Daily Plan (0.15.535) |
| POST | `/photo-slots/daily-plan/files` | uploadDailyPlanPhoto | Add a photo to a site of the Daily Plan (0.15.535) |
| DELETE | `/photo-slots/daily-plan/{slot_id}/files/{file_id}` | withdrawDailyPlanPhoto | Withdraw a photo of the Daily Plan (0.15.535) |
| GET | `/photo-slots/status-update` | listStatusUpdatePhotos | The photos of the Status Update (0.15.535) |
| POST | `/photo-slots/status-update/files` | uploadStatusUpdatePhoto | Add a photo to a site of the Status Update (0.15.535) |
| DELETE | `/photo-slots/status-update/{slot_id}/files/{file_id}` | withdrawStatusUpdatePhoto | Withdraw a photo of the Status Update (0.15.535) |
| POST | `/sites/{site_id}/document-overrides` | createSiteDocumentOverride | Mark a document not required for one site (0097) |

## exports

| Method | Path | Operation | Summary |
|---|---|---|---|
| GET | `/exports/master` | listMasterExports | The caller's recent Master exports (within the retention window) |
| POST | `/exports/master` | startMasterExport | Start a full, partial or current-view export in the Site Master layout (job; needs the `export` grant) |
| GET | `/exports/master/{export_id}/download` | downloadMasterExport | Download a finished export (audited before streaming) |
| GET | `/exports/parts` | listExportParts | The parts the caller may export (the choices of the export dialog) |
| GET | `/exports/schedules` | listExportSchedules | The caller's scheduled Master exports (0.15.151) |
| PUT | `/exports/schedules` | saveExportSchedule | Create or change a scheduled Master export (0.15.151) |
| DELETE | `/exports/schedules/{id}` | deleteExportSchedule | Delete a scheduled Master export (0.15.151) |
| GET | `/exports/unattended` | getExportUnattended | Whether scheduled exports may run unattended (export.unattended) |
| PUT | `/exports/unattended` | setExportUnattended | Switch unattended scheduled exports on or off (reason, If-Match, audited) |

## finance

| Method | Path | Operation | Summary |
|---|---|---|---|
| GET | `/finance-hub/controls` | getFinanceControls | Finance controls over the existing registers (0.15.1065) |

## forms

| Method | Path | Operation | Summary |
|---|---|---|---|
| GET | `/form-templates` | listFormTemplates | HTML form templates and their versions |
| POST | `/form-templates/{form_kind}/versions` | uploadFormTemplateVersion | Upload a new HTML template version (step-up) |
| GET | `/generated-forms` | listGeneratedForms | Forms issued by the system |
| POST | `/generated-forms` | prepareGeneratedForm | Prepare the record for a DN, RN, PAC, FAC or snag list |
| GET | `/generated-forms/{form_id}` | getGeneratedForm | One form |
| PATCH | `/generated-forms/{form_id}` | updateGeneratedForm | Edit a prepared form (before generation) |
| GET | `/generated-forms/{form_id}/download` | downloadGeneratedForm | Download the PDF (audited) |
| POST | `/generated-forms/{form_id}/generate` | generateFormPdf | Generate the numbered PDF (template version recorded) |
| POST | `/generated-forms/{form_id}/void` | voidGeneratedForm | Void a wrong form with a reason, optionally reissue (step-up) |
| GET | `/number-sequences` | listNumberSequences | Numbering sequences |
| POST | `/number-sequences` | createNumberSequence | Create a sequence (System Admin or a delegate of settings.edit for all regions) |
| PATCH | `/number-sequences/{sequence_key}` | updateNumberSequence | Change pattern, reset rule or deactivate |

## groups

| Method | Path | Operation | Summary |
|---|---|---|---|
| GET | `/groups` | listGroups | Groups with member counts and matrix usage |
| POST | `/groups` | createGroup | Create a group (step-up) |
| GET | `/groups/{group_id}` | getGroup | One group with members |
| PATCH | `/groups/{group_id}` | updateGroup | Rename, describe or deactivate a group (step-up) |
| POST | `/groups/{group_id}/members` | addGroupMembers | Add members (step-up) |
| DELETE | `/groups/{group_id}/members/{user_id}` | removeGroupMember | Remove a member (step-up) |

## insights

| Method | Path | Operation | Summary |
|---|---|---|---|
| GET | `/capacity/plan` | getCapacityPlan | The weekly capacity against the planned tasks, per region and skill (0.15.595) |
| GET | `/knowledge/lessons` | listKnowledgeLessons | The knowledge base, the lessons of the project (0.15.8603) |
| GET | `/registers/{register_key}/records/{record_id}/time-in-state` | getRegisterRecordTimeInState | How long a register record has sat in its current state (0.15.17, F1) |
| GET | `/reports/site-compare` | getSiteCompare | Two sites side by side (0.15.1494) |
| GET | `/reports/stage-times` | getStageTimesReport | The slowest stages across sites, ranked (0.15.482) |
| GET | `/reports/state-durations` | getStateDurationsReport | Median and P85 working days per state, per stage or register, per region (0.15.17, F1) |
| GET | `/reports/team-calendar` | getTeamCalendar | Open planned tasks with the person each is pinned to (N-087, read only) |
| GET | `/reports/time-in-state` | getTimeInStateReport | Time in each level, per person or per team (0.4.10, X4) |
| GET | `/reports/workload` | getWorkload | Open and late tasks per holder (0.4.10, X5) |
| GET | `/sites/{site_id}/stage-times` | getSiteStageTimes | Time in each stage of a site, slowest first (0.15.482) |
| GET | `/tasks/{task_id}/blocked-by` | getTaskBlockedBy | What the task waits for (0.4.10, X6) |
| GET | `/tasks/{task_id}/time-in-state` | getTaskTimeInState | How long the task sat at each level (0.4.10, X4) |

## intake

| Method | Path | Operation | Summary |
|---|---|---|---|
| GET | `/intake-forms` | listIntakeForms | The public intake forms the caller manages (all of them for a System Admin) |
| POST | `/intake-forms` | createIntakeForm | Make a public intake form and its link |
| PATCH | `/intake-forms/{id}` | updateIntakeForm | Change a form, switch it off or on, set its expiry and limits |
| DELETE | `/intake-forms/{id}` | deleteIntakeForm | Delete a form that is switched off |
| POST | `/intake-forms/{id}/replace-link` | replaceIntakeFormLink | Make a new link; the old one stops working at once |
| GET | `/intake-forms/{id}/submissions` | listIntakeSubmissions | The last 50 submissions of a form |
| GET | `/public/intake/{token}` | getPublicIntakeForm | What the shared page shows (public, no session) |
| POST | `/public/intake/{token}` | submitPublicIntakeForm | Send the form (public, no session) |

## invitations

| Method | Path | Operation | Summary |
|---|---|---|---|
| GET | `/invitations/{token}` | getInvitationByToken | What the accept page shows for an invitation link (public, no session) |
| POST | `/invitations/{token}/accept` | acceptInvitation | Choose a password and create the account (public, no session) |

## labels

| Method | Path | Operation | Summary |
|---|---|---|---|
| GET | `/labels` | listLabels | The caller's own labels (0.15.620) |
| POST | `/labels` | createLabel | Make a label (0.15.620) |
| GET | `/labels/links` | listLabelLinks | The caller's labels on records of one kind (0.15.620) |
| PATCH | `/labels/{id}` | updateLabel | Rename or recolour a label (0.15.620) |
| POST | `/labels/{id}/archive` | archiveLabel | Hide a label (0.15.620) |
| POST | `/labels/{id}/assign` | assignLabel | Put a label on a record (0.15.620) |
| POST | `/labels/{id}/unassign` | unassignLabel | Take a label off a record (0.15.620) |

## library

| Method | Path | Operation | Summary |
|---|---|---|---|
| GET | `/library/archive` | getLibraryArchive | Library > Archive, one card per document type with a file or a generated document, grouped by stream |
| GET | `/library/archive/rows` | listLibraryArchiveRows | The Archive list (one row per document of a site; superseded versions on request) |
| POST | `/library/archive/zip` | startLibraryArchiveZip | Bulk download of the Archive list as a zip, by its filter |
| GET | `/library/form-templates` | listLibraryFormTemplates | Settings > Documents > Form templates, every version of every form |
| POST | `/library/form-templates` | createLibraryFormTemplate | Upload a form or a new version of it (a draft) |
| POST | `/library/form-templates/{template_id}/approve` | approveLibraryFormTemplate | Approve a draft version (it replaces the version in force) (step-up) |
| GET | `/library/form-templates/{template_id}/html` | getLibraryFormTemplateHtml | The HTML of one version (to start a new version from it) |
| POST | `/library/form-templates/{template_id}/retire` | retireLibraryFormTemplate | Retire a version (it leaves Library > Forms; generated documents keep it) (step-up) |
| GET | `/library/forms` | listLibraryForms | Library > Forms, every approved document form (0.15.70, W5) |
| POST | `/library/forms/{template_id}/generate` | generateLibraryDocument | Generate the filled document of a site (the copy enters the Archive as "generated") |
| POST | `/library/forms/{template_id}/preview` | previewLibraryForm | The auto-filled preview of a form for a site (no number taken) |
| GET | `/library/generated/{doc_id}/download` | downloadLibraryDocument | The file of a generated document (download, print or view; audited) |
| POST | `/library/generated/{doc_id}/void` | voidLibraryDocument | Void a wrong generated document with a reason (the number stays issued) (step-up) |

## lists

| Method | Path | Operation | Summary |
|---|---|---|---|
| GET | `/list-catalogues` | listListCatalogues | The list catalogue (every list with its values) |
| POST | `/list-catalogues` | createListCatalogue | Add a list (System Admin or a delegate of fields edit for all regions) |
| GET | `/list-catalogues/{catalogue_code}` | getListCatalogue | One list with its values and the fields that use it |
| PATCH | `/list-catalogues/{catalogue_code}` | updateListCatalogue | Rename, mark critical, confirm or deactivate a list (never deleted) |
| POST | `/list-catalogues/{catalogue_code}/values` | createListValue | Add a value to a list |
| PATCH | `/list-catalogues/{catalogue_code}/values/{value_id}` | updateListValue | Relabel, add aliases or groups, reorder or deactivate a value (never deleted; the code is fixed) |
| DELETE | `/list-catalogues/{catalogue_code}/values/{value_id}` | deleteListValue | Hard delete of a value that is not used (F17) |

## mailbox

| Method | Path | Operation | Summary |
|---|---|---|---|
| GET | `/mailbox/account` | getMailAccount | The caller's own mailbox (null when none is connected) |
| PUT | `/mailbox/account` | connectMailAccount | Connect or replace the caller's mailbox |
| DELETE | `/mailbox/account` | disconnectMailAccount | Disconnect the caller's mailbox |
| GET | `/mailbox/messages` | getMailMessages | The caller's stored mail (list, newest first) |
| GET | `/mailbox/messages/{id}` | getMailMessage | One stored message with its sanitized body |
| POST | `/mailbox/messages/{id}/read` | markMailMessageRead | Mark one message read or unread |
| GET | `/mailbox/module` | getMailModule | The Mail section switch of the company |
| PUT | `/mailbox/module` | setMailModule | Switch the Mail section on or off (System Admin) |
| POST | `/mailbox/send` | sendMailMessage | Send a message from the caller's mailbox |
| GET | `/mailbox/shared` | getMailSharedInboxes | The shared inboxes the caller belongs to (System Admin: all) |
| PUT | `/mailbox/shared` | saveMailSharedInbox | Create or update a shared inbox (System Admin) |
| POST | `/mailbox/shared/items/{id}/claim` | claimMailSharedItem | Claim one queue item |
| POST | `/mailbox/shared/items/{id}/done` | doneMailSharedItem | Close one queue item with a note |
| GET | `/mailbox/shared/{id}/items` | getMailSharedItems | The queue items of one shared inbox |
| POST | `/mailbox/shared/{id}/items` | postMailSharedItem | Put one message into a shared inbox |
| POST | `/mailbox/sync` | syncMailAccount | Fetch new mail from the provider now (on demand) |
| GET | `/mailbox/sync-log` | getMailSyncLog | The caller's own sync and send log |

## matrix

| Method | Path | Operation | Summary |
|---|---|---|---|
| GET | `/matrix` | getMatrix | Responsibility Matrix for a workflow version, with self-skip preview |
| PATCH | `/matrix` | updateMatrix | Save changed cells and stage level counts in one step (step-up) |
| DELETE | `/matrix/cells/{cell_id}` | deleteMatrixCell | Delete a region or task override cell of the Responsibility Matrix (0.6.1, owner answer Q86) (step-up) |
| GET | `/matrix/coverage` | getMatrixCoverage | Matrix cells with nobody to act (read only, admin) |
| GET | `/matrix/levels` | getLevelOverview | How every kind of record is approved, in one shape (read only, admin) |
| GET | `/matrix/simulate` | simulateMatrix | Who would hold L1 and L2 for a site and a task or register (read only, admin) |

## me

| Method | Path | Operation | Summary |
|---|---|---|---|
| GET | `/me` | getMe | My profile, assignments and effective permissions (drives navigation) |
| GET | `/me/day` | myDay | The counts of the "My day" strip on Home |
| POST | `/me/email-change` | requestMyEmailChange | Ask for a new email (an admin approves it) (0.9.2) |
| DELETE | `/me/email-change` | cancelMyEmailChange | Cancel my pending email change (0.9.2) |
| POST | `/me/email-change/resend` | resendMyEmailChangeCode | Mail a new code to the new address (0.12.6) |
| POST | `/me/email-change/verify` | verifyMyEmailChange | Confirm the new address with the code mailed to it (0.12.6) |
| GET | `/me/menu-counts` | getMenuCounts | The two menu numbers (approvals and my work) in one light call |
| POST | `/me/notify-admins` | notifyAdmins | Pending user asks the System Admins for an assignment |
| GET | `/me/passkeys` | listMyPasskeys | My passkeys (0.15.194) |
| POST | `/me/passkeys/register/options` | startPasskeyRegistration | Start adding a passkey (step-up) (0.15.194) (step-up) |
| POST | `/me/passkeys/register/verify` | finishPasskeyRegistration | Finish adding a passkey (step-up) (0.15.194) (step-up) |
| DELETE | `/me/passkeys/{id}` | removeMyPasskey | Remove one of my passkeys (step-up) (0.15.194) (step-up) |
| POST | `/me/password` | changeMyPassword | Change my password from the profile (0.9.2) |
| POST | `/me/phone-change` | requestMyPhoneChange | Ask for a new sign-in phone (an admin approves it) (0.12.6) |
| DELETE | `/me/phone-change` | cancelMyPhoneChange | Cancel my pending phone change (0.12.6) |
| PATCH | `/me/preferences` | updateMyPreferences | Change language and theme |
| GET | `/me/profile` | getMyProfile | My profile (0.9.2) |
| PATCH | `/me/profile` | updateMyProfile | Change my own name, phone, language or theme (0.9.2) |
| GET | `/me/sessions` | listMySessions | My own live sessions (devices) |
| POST | `/me/sessions/revoke-others` | revokeMyOtherSessions | Sign out of every other device |
| POST | `/me/sessions/{session_id}/revoke` | revokeMySession | Sign out of one of my other devices |
| GET | `/me/tasks` | listMyTasks | My Work (tasks where I am an eligible holder or the claimant) |
| GET | `/me/tasks.ics` | myTasksIcs | My Work as an iCalendar file |
| POST | `/me/two-factor/disable` | disableMyTwoFactor | Turn two-factor off myself (0.9.2) |
| POST | `/me/two-factor/enrol/confirm` | confirmMyTwoFactorEnrolment | Turn two-factor on myself, step 2 - confirm with a code (0.9.2) |
| POST | `/me/two-factor/enrol/start` | startMyTwoFactorEnrolment | Turn two-factor on myself, step 1 - a secret for the QR code (0.9.2) (step-up) |

## media

| Method | Path | Operation | Summary |
|---|---|---|---|
| POST | `/media/exports` | startMediaExport | Export a selection of gallery items as a zip with an index (0.15.532) (step-up) |
| GET | `/media/exports/{id}` | getMediaExport | State of one media export (0.15.532) |
| GET | `/media/exports/{id}/download` | downloadMediaExport | Download a finished media export (0.15.532) |
| GET | `/media/facets` | getMediaFacets | The filter values of the gallery for the caller (0.15.292) |
| POST | `/media/geo/scan` | scanMediaGeo | Read the location of older images (0.15.539) |
| GET | `/media/geo/settings` | getMediaGeoSettings | The geotag settings of the Media gallery (0.15.539) |
| PUT | `/media/geo/settings` | setMediaGeoSettings | Set the geotag settings (reason, step-up, If-Match, audited) (0.15.539) (step-up) |
| GET | `/media/geo/status` | getMediaGeoStatus | How many images have been scanned for a location (0.15.539) |
| GET | `/media/items` | listMediaItems | The images the caller may see, newest first (0.15.292) |
| GET | `/media/items/{kind}/{id}/thumbnail` | getMediaThumbnail | A thumbnail of one gallery item (0.15.292) |
| GET | `/media/settings` | getMediaSettings | The Media gallery settings (0.15.292) |
| PUT | `/media/settings` | setMediaSettings | Set the Media gallery settings (reason, step-up, If-Match, audited) (0.15.292) (step-up) |

## messages

| Method | Path | Operation | Summary |
|---|---|---|---|
| GET | `/messages/contacts` | getMessageContacts | Who I may start a thread with |
| GET | `/messages/threads` | listMessageThreads | My threads, most recent activity first |
| POST | `/messages/threads` | startMessageThread | Start a thread with my manager, one of my reports, or (System Admin) anyone |
| GET | `/messages/threads/{thread_id}` | getMessageThread | One thread, the original message first, then the replies newest first |
| POST | `/messages/threads/{thread_id}/read` | markMessageThreadRead | Mark a thread read for me |
| POST | `/messages/threads/{thread_id}/replies` | replyToMessageThread | Reply in a thread (participants only) |

## mfa-exemption

| Method | Path | Operation | Summary |
|---|---|---|---|
| GET | `/users/{user_id}/mfa-exemption` | getMfaExemption | MFA exemption of a user |
| PUT | `/users/{user_id}/mfa-exemption` | setMfaExemption | Exempt a user from Sham PMIS MFA requirement (step-up) |
| POST | `/users/{user_id}/mfa-exemption/revoke` | revokeMfaExemption | Clear the exemption (step-up) |

## notifications

| Method | Path | Operation | Summary |
|---|---|---|---|
| GET | `/admin/notification-escalation` | getNotificationEscalation | Notify-only escalation steps (System Admin) |
| PUT | `/admin/notification-escalation` | setNotificationEscalation | Replace the escalation steps (audited, reason required) |
| GET | `/admin/notification-personal` | getNotificationPersonalSettings | Org switches of the personal notification layer (System Admin) |
| PUT | `/admin/notification-personal` | setNotificationPersonalSettings | Change the org switches (audited, reason required) |
| GET | `/admin/web-push` | getAdminWebPush | Web Push on or off, with counts (System Admin) |
| GET | `/me/calendar-feed` | getMyCalendarFeed | State of the caller's personal calendar feed |
| POST | `/me/calendar-feed` | setMyCalendarFeed | Turn on or rotate the personal calendar feed |
| DELETE | `/me/calendar-feed` | revokeMyCalendarFeed | Turn off the personal calendar feed |
| GET | `/me/calendar-feed/{file}` | readMyCalendarFeed | Read a personal calendar feed (secret link, no session) |
| GET | `/me/follows` | listMyFollows | What I follow, limited to what I can still read (0.4.10, X2) |
| GET | `/me/notification-preferences` | getNotificationPreferences | My channel preferences per kind |
| PUT | `/me/notification-preferences` | setNotificationPreferences | Replace my preferences |
| GET | `/me/notification-prefs` | getMyNotificationPrefs | The caller's notification choices, do-not-disturb and snooze |
| PUT | `/me/notification-prefs` | setMyNotificationPrefs | Save the caller's type choices and do-not-disturb |
| GET | `/me/notification-prefs/decisions` | listMyNotificationDecisions | Notices the caller's own settings stopped or held (newest first, up to 50) |
| POST | `/me/notification-prefs/snooze` | snoozeMyNotifications | Hold the caller's e-mail and push until a time |
| POST | `/me/notification-prefs/test` | testMyNotification | Send the caller a test notice |
| GET | `/me/push` | getMyPush | Web Push status of the caller (own browsers) |
| POST | `/me/push/subscribe` | subscribeMyPush | Turn on Web Push for the caller's browser |
| POST | `/me/push/unsubscribe` | unsubscribeMyPush | Turn off Web Push for the caller's browser |
| GET | `/notifications` | listNotifications | My in-app notifications |
| POST | `/notifications/read-all` | markAllNotificationsRead | Mark all as read |
| POST | `/notifications/{notification_id}/read` | markNotificationRead | Mark one as read |
| POST | `/notifications/{notification_id}/snooze` | snoozeNotification | Hide a notification until a date (0.4.10, X1) |
| POST | `/notifications/{notification_id}/unread` | markNotificationUnread | Mark one as unread (0.4.10, X1) |
| PUT | `/registers/{register_key}/records/{record_id}/follow` | followRegisterRecord | Follow a register record (0.4.10, X2) |
| DELETE | `/registers/{register_key}/records/{record_id}/follow` | unfollowRegisterRecord | Stop following a register record (0.4.10, X2) |
| PUT | `/sites/{site_id}/follow` | followSite | Follow a site (0.4.10, X2) |
| DELETE | `/sites/{site_id}/follow` | unfollowSite | Stop following a site (0.4.10, X2) |

## permissions

| Method | Path | Operation | Summary |
|---|---|---|---|
| GET | `/access-requests` | listAccessRequests | Access requests (for someone who may edit permission profiles) |
| POST | `/access-requests` | createAccessRequest | Ask for access to the page you are on (N-045 option B) |
| GET | `/access-requests/texts` | getAccessRequestTexts | Notice texts of access requests |
| PUT | `/access-requests/texts` | putAccessRequestTexts | Save the notice texts of access requests |
| POST | `/access-requests/{request_id}/decision` | decideAccessRequest | Record the decision on an access request (no grant is made here) |
| GET | `/permission-profiles` | listPermissionProfiles | Named permission profiles |
| POST | `/permission-profiles` | createPermissionProfile | Create a profile with its grid and field rules (step-up) |
| GET | `/permission-profiles/{profile_id}` | getPermissionProfile | One profile |
| PUT | `/permission-profiles/{profile_id}` | replacePermissionProfile | Replace the grid and field rules of a profile (or deactivate it) (step-up) |
| GET | `/permissions/catalogue` | getPermissionCatalogue | Modules, screens, actions and delegable rights (for the grid editor) |
| GET | `/permissions/unopenable-modules` | getUnopenableModules | Modules that no active profile gives View to (read-only warning) |

## presence

| Method | Path | Operation | Summary |
|---|---|---|---|
| GET | `/presence/editing` | listEditPresence | The other current editors of an entity (0.15.246) |
| POST | `/presence/editing` | pingEditPresence | The caller is editing this entity (heartbeat, 0.15.246) |
| POST | `/presence/editing/stop` | stopEditPresence | The caller stopped editing this entity (0.15.246) |

## project-status

| Method | Path | Operation | Summary |
|---|---|---|---|
| GET | `/project-status` | getProjectStatus | Project Status (ends at HOTO) with the weight-set version used |
| GET | `/project-status/manual-items` | listManualProjectStatusItems | The central Project Status items with their manual percentage and its history (0.11.0, Q118) |
| POST | `/project-status/manual-items/{item_code}/plan` | setManualProjectStatusPlan | Set the approved plan of a central item (0.12.7, Q177) |
| POST | `/project-status/manual-items/{item_code}/values` | addManualProjectStatusValue | Enter a manual percentage for a central item (0.11.0, Q118) |
| GET | `/project-status/snapshots` | listProjectStatusSnapshots | Saved weekly snapshots (values frozen at the time) |

## qc

| Method | Path | Operation | Summary |
|---|---|---|---|
| GET | `/sites/{site_id}/snags` | listSiteSnags | Snags of a site (the open count of each stream, CW or TE, drives the lock of its PAC and FAC) |
| POST | `/sites/{site_id}/snags` | createSnag | Raise a snag |
| GET | `/snag-severities` | listSnagSeverities | The severity catalogue of QC snags (Q233) |
| PUT | `/snag-severities` | setSnagSeverities | Replace the severity catalogue (System Admin or a delegate of document_types edit) |
| GET | `/snag-types` | listSnagTypes | Snag types with photo requirements |
| POST | `/snag-types` | createSnagType | Define a snag type |
| PATCH | `/snag-types/{snag_type_id}` | updateSnagType | Change photo rules or deactivate |
| GET | `/snags/{snag_id}` | getSnag | One snag with photos |
| PATCH | `/snags/{snag_id}` | updateSnag | Edit title or description |
| POST | `/snags/{snag_id}/approve` | approveSnag | Approve: closes the snag (step-up) |
| POST | `/snags/{snag_id}/photos` | uploadSnagPhoto | Upload a fresh photo of the fix |
| DELETE | `/snags/{snag_id}/photos/{photo_id}` | withdrawSnagPhoto | Withdraw a photo of the fix before submission (it stays on record) |
| POST | `/snags/{snag_id}/photos/{photo_id}/evidence` | decideSnagEvidence | Accept or reject a photo kept as pending evidence (L2) (step-up) |
| POST | `/snags/{snag_id}/reject` | rejectSnag | Reject back to L1 with a note |
| POST | `/snags/{snag_id}/review` | reviewSnag | Review (not a step of a snag) |
| POST | `/snags/{snag_id}/submit` | submitSnag | Submit the fix photos for review (site engineer) |

## reassignment

| Method | Path | Operation | Summary |
|---|---|---|---|
| GET | `/reassignments/alerts` | listReassignmentAlerts | Tasks that need a lead decision (absent holder or idle) |
| GET | `/reassignments/eligible-users` | listEligibleReassignees | People who may receive the task(s) |
| POST | `/tasks/reassign` | reassignTasks | Decide for one task, one site, or all open tasks of a person (B12b) |
| POST | `/tasks/{task_id}/act-on-behalf` | actOnBehalf | Act on the task's current level on behalf of its assignee (B12b choice 3) (step-up) |

## record-templates

| Method | Path | Operation | Summary |
|---|---|---|---|
| GET | `/record-templates` | listRecordTemplates | The caller's own templates of one register (0.15.621) |
| POST | `/record-templates` | saveRecordTemplate | Save field values as a template (0.15.621) |
| POST | `/record-templates/{id}/archive` | archiveRecordTemplate | Hide a template (0.15.621) |

## regions

| Method | Path | Operation | Summary |
|---|---|---|---|
| GET | `/regions` | listRegions | The 7 regions (with the caller's visibility flag) |

## registers

| Method | Path | Operation | Summary |
|---|---|---|---|
| GET | `/companies/compliance` | listCompanyCompliance | The document status of every active company (the red chip of the company list) |
| POST | `/companies/import` | importCompanyTemplate | Apply a filled company template (contacts, documents or onboarding checklist) |
| GET | `/companies/onboarding` | listCompanyOnboarding | The onboarding progress of every active company (the chip of the company list) |
| POST | `/companies/onboarding-bulk` | bulkCompanyOnboarding | Set one checklist item to one status for many companies |
| GET | `/companies/{id}/compliance` | getCompanyCompliance | The document status of one company |
| GET | `/companies/{id}/contacts` | listCompanyContacts | The contacts of a company (hidden ones included) |
| POST | `/companies/{id}/contacts` | createCompanyContact | Add a contact to a company |
| PATCH | `/companies/{id}/contacts/{contact_id}` | updateCompanyContact | Change or hide a contact (If-Match) |
| GET | `/companies/{id}/documents` | listCompanyDocuments | The documents and certificates of a company (hidden ones included) |
| POST | `/companies/{id}/documents` | createCompanyDocument | Add a document or certificate (multipart, the file is optional) |
| PATCH | `/companies/{id}/documents/{doc_id}` | updateCompanyDocument | Change or hide a document (If-Match; a new file replaces the file of this row) |
| GET | `/companies/{id}/documents/{doc_id}/file` | downloadCompanyDocumentFile | Download the file of a company document (audited, covered by the uploaded files download lock) |
| GET | `/companies/{id}/onboarding` | getCompanyOnboarding | The onboarding checklist of one company |
| PUT | `/companies/{id}/onboarding/{item}` | setCompanyOnboardingStatus | Set the status of one checklist item |
| GET | `/companies/{party_id}/score` | getCompanyScore | Score of one company with its factors |
| POST | `/companies/{party_id}/score/adjustment` | setCompanyScoreAdjustment | Set the bounded manual adjustment of the total (reason required, audited) |
| GET | `/companies/{party_id}/score/history` | getCompanyScoreHistory | Frozen monthly scores of one company with the trend |
| GET | `/custom-registers` | listCustomRegisters | The custom registers (hidden ones too) with their usage and the limit |
| POST | `/custom-registers` | createCustomRegister | Create a custom register (disabled until it has columns and is enabled) (step-up) |
| GET | `/custom-registers/{key}` | getCustomRegister | One custom register |
| PATCH | `/custom-registers/{key}` | updateCustomRegister | Rename, hide or show a custom register (step-up) |
| POST | `/custom-registers/{key}/enable` | enableCustomRegister | Enable a custom register (menu key, template, permission module) (step-up) |
| GET | `/entities/{kind}/{id}/related` | listEntityRelated | The records linked to a site, company, task, snag, document or warehouse item (0.15.904) |
| POST | `/field-trips` | requestFieldTrip | Request a vehicle, an advance and/or an assignment letter from any plan step or visit |
| GET | `/field-trips/open` | listFieldTripOpen | The already-open advances and bookings of one engineer at one site (the extend-instead prompt) |
| GET | `/fleet/availability` | listFleetAvailability | Bookable vehicles that are free in a date range |
| POST | `/incident-investigations` | saveIncidentInvestigation | Save a structured incident investigation (GAP2-09) |
| POST | `/incident-investigations/capa` | saveIncidentCapa | Save an incident CAPA action (GAP2-09) |
| POST | `/incident-investigations/close` | closeIncidentInvestigation | Close an incident investigation (GAP2-09) |
| GET | `/incident-investigations/indicators` | getIncidentSafetyIndicators | Incident safety indicators (GAP2-09) |
| GET | `/issues/stopped-rows` | listIssueStoppedRows | Derived "stopped at" issue rows (computed, never stored) |
| POST | `/pm-schedules/{schedule_id}/generate` | generatePmScheduleDraft | Create the draft of a due schedule, as the caller (0.15.161) |
| GET | `/recycle-bin` | getRecycleBin | Voided register records that can still be restored (System Admin) |
| PUT | `/recycle-bin/retention` | setRecycleBinRetention | Set the retention of the recycle bin (System Admin) |
| POST | `/recycle-bin/{id}/restore` | restoreRegisterRecord | Restore a voided register record to a draft (System Admin) |
| GET | `/registers` | listRegisters | Register catalogue (13 registers and Dismantle) with fields the caller may see |
| GET | `/registers/car_dispatcher/order-options` | listCarDispatcherOrderOptions | The approved, active Procurement orders a warehouse receipt may name (0.15.90) |
| POST | `/registers/car_dispatcher/records/{record_id}/extend` | extendCarBooking | Extend a reserved booking with a child booking (Q501) (step-up) |
| GET | `/registers/change_control/order-options` | listChangeControlOrderOptions | The approved, active Procurement orders a Change Control record may name (0.15.225) |
| GET | `/registers/contractor-companies` | listContractorCompanies | Companies a Procurement, GECOL or HLC record can name as its Contractor |
| GET | `/registers/dismantle/order-options` | listDismantleOrderOptions | The approved, active Procurement orders a Dismantle part may take its contractor from (Q114) |
| GET | `/registers/dismantle/rn-options` | listDismantleRnOptions | The received Warehouse RNs that can close a Dismantle part (0.15.110) |
| GET | `/registers/financial_advances/advance-options` | listAdvanceOptions | The advances an expense or settlement may name (0.15.330) |
| GET | `/registers/financial_advances/order-options` | listFinancialAdvanceOrderOptions | The approved, active Procurement orders a warehouse receipt may name (0.15.90) |
| POST | `/registers/financial_advances/records/{record_id}/top-up` | topUpAdvance | Top up or extend a disbursed advance with a child advance (Q501) (step-up) |
| POST | `/registers/hlc/legacy-migration` | migrateLegacyHlcRequests | Move the legacy HLC requests into Procurement drafts (Q139, one-time) |
| PUT | `/registers/hlc/records/{record_id}/purchase-requests` | setHlcPurchaseRequests | Name the HLC purchase requests an HLC record covers (Q150) |
| GET | `/registers/invoices/order-options` | listInvoiceOrderOptions | The approved, active Procurement orders an invoice may name (0.15.330) |
| GET | `/registers/invoices/supplier-options` | listInvoiceSupplierOptions | The companies an invoice may name as its supplier (0.15.330) |
| GET | `/registers/issues/order-options` | listIssueOrderOptions | The approved, active Procurement orders a Issue log record may name (0.15.95) |
| GET | `/registers/issues/risk-options` | listIssueRiskOptions | The risks an Issue may name as realised (0.15.112) |
| GET | `/registers/links/orphans` | listRegisterLinkOrphans | Orphan counts of the declared links (0.15.512) |
| GET | `/registers/procurement/records/{record_id}/readiness` | getAssignmentReadiness | The readiness of a Procurement assignment (Ready to mobilize) |
| GET | `/registers/procurement/{entity_id}/receipts` | listProcurementOrderReceipts | The warehouse receipts against a Procurement order (0.15.91) |
| GET | `/registers/quality/order-options` | listQualityOrderOptions | The approved, active Procurement orders a Quality record may name (0.15.95) |
| POST | `/registers/quality/records/{record_id}/cancel-snag` | cancelQualitySnagRecord | Cancel an approved Quality snag record that was entered by mistake (System Admin, 0.13.2, Q267) (step-up) |
| POST | `/registers/risks/{entity_id}/create-issues` | createRiskIssues | Create issue on a Materialized risk (5139) |
| GET | `/registers/risks/{entity_id}/issues` | listRiskRealisedIssues | The issues that realise a risk (0.15.112) |
| GET | `/registers/site-linked/{site_id}` | getSiteLinkedRecords | The records of a site per register, with the records they point to (0.15.511) |
| GET | `/registers/site-relations/{site_id}` | getSiteRelations | The relations map of a site, from the declared links (0.15.859) |
| GET | `/registers/warehouse/order-options` | listWarehouseOrderOptions | The approved, active Procurement orders a warehouse receipt may name (0.15.90) |
| GET | `/registers/{key}/link-options/{field}` | listRegisterLinkOptions | The records a declared link field may name (0.15.332) |
| GET | `/registers/{key}/link-suggest/{field}` | getRegisterLinkSuggest | The closest records to propose for an empty link field (0.15.1625) |
| GET | `/registers/{key}/links` | listRegisterLinks | The declared links of a register (0.15.332) |
| GET | `/registers/{key}/save-warnings` | getRegisterSaveWarnings | The conflicts a draft record would meet later (0.15.1626) |
| PATCH | `/registers/{register_key}` | renameRegister | Rename a register (English and Arabic) |
| POST | `/registers/{register_key}/columns/{field_code}/lock` | lockRegisterColumn | Lock a column for every record of the register (0.15.22) (step-up) |
| DELETE | `/registers/{register_key}/columns/{field_code}/lock` | unlockRegisterColumn | Unlock a column (0.15.22) (step-up) |
| GET | `/registers/{register_key}/duplicate-check` | checkRegisterDuplicateNumber | Does another record already hold this PR / PO number (warn only) |
| GET | `/registers/{register_key}/fields` | getRegisterColumns | The columns, sections and name of a register, for the admin (also inactive columns, with usage) |
| POST | `/registers/{register_key}/fields` | createRegisterColumn | Add a column to a register |
| PUT | `/registers/{register_key}/fields-order` | reorderRegisterColumns | Set the order of columns (the list is the new order) |
| PATCH | `/registers/{register_key}/fields/{code}` | updateRegisterColumn | Edit a column (rename, required, section, order, visibility, deactivate, reactivate, change of type) (step-up) |
| DELETE | `/registers/{register_key}/fields/{code}` | deleteRegisterColumn | Delete a column (hard when no record ever held a value, otherwise deactivate) (step-up) |
| PUT | `/registers/{register_key}/fields/{code}/default` | setRegisterFieldDefault | Set or clear the default value of a register column |
| GET | `/registers/{register_key}/fields/{code}/impact` | getRegisterColumnImpact | The preview of a change or a delete (nothing is written), with the dependency report of the column (0.15.1876) |
| PUT | `/registers/{register_key}/fields/{code}/prefill-from-last` | setRegisterFieldPrefill | Switch the prefill-from-latest-record flag of a register column |
| PUT | `/registers/{register_key}/fields/{code}/warn-duplicates` | setRegisterFieldWarnDuplicates | Switch the duplicate-number warning of a register text column |
| GET | `/registers/{register_key}/records` | listRegisterRecords | Records of a register |
| POST | `/registers/{register_key}/records` | createRegisterRecord | Create a record (state `entry`) |
| GET | `/registers/{register_key}/records/{record_id}` | getRegisterRecord | One record |
| PATCH | `/registers/{register_key}/records/{record_id}` | updateRegisterRecord | Edit while in `entry` |
| POST | `/registers/{register_key}/records/{record_id}/approve` | approveRegisterRecord | Approve (final level) (step-up) |
| POST | `/registers/{register_key}/records/{record_id}/claim` | claimRegisterRecord | Claim a group-held level (any one member) |
| GET | `/registers/{register_key}/records/{record_id}/comments` | listRegisterRecordComments | Comment thread of a register record (0.4.10, X3) |
| POST | `/registers/{register_key}/records/{record_id}/comments` | addRegisterRecordComment | Add a comment with mentions (0.4.10, X3) |
| GET | `/registers/{register_key}/records/{record_id}/history` | getRegisterRecordHistory | Steps of one version (timeline), including auto-skips |
| GET | `/registers/{register_key}/records/{record_id}/legacy-conversion` | getLegacyConversion | Q111. A proposal of the structured values from the old free text of a meeting |
| POST | `/registers/{register_key}/records/{record_id}/legacy-conversion` | applyLegacyConversion | Q111. Apply the reviewed values (once per meeting) |
| POST | `/registers/{register_key}/records/{record_id}/lock` | lockRegisterRecord | Lock a record (read-only except for a System Admin) (0.15.22) (step-up) |
| DELETE | `/registers/{register_key}/records/{record_id}/lock` | unlockRegisterRecord | Unlock a record (0.15.22) (step-up) |
| POST | `/registers/{register_key}/records/{record_id}/reject` | rejectRegisterRecord | Reject one level back with a note |
| POST | `/registers/{register_key}/records/{record_id}/release` | releaseRegisterRecord | Release my claim back to the group |
| POST | `/registers/{register_key}/records/{record_id}/review` | reviewRegisterRecord | Review (level 2 holder); moves to approval, or finishes at a 2-level register |
| GET | `/registers/{register_key}/records/{record_id}/slots` | listRegisterRecordSlots | The document slots of a register record (Q131) |
| POST | `/registers/{register_key}/records/{record_id}/slots` | addRegisterRecordSlot | Add a slot to the record (one more candidate, or a conditional document that applies) |
| POST | `/registers/{register_key}/records/{record_id}/slots/{slot_id}/files` | uploadRegisterRecordSlotFile | Upload a file into a slot of a register record |
| DELETE | `/registers/{register_key}/records/{record_id}/slots/{slot_id}/files/{file_id}` | withdrawRegisterRecordSlotFile | Withdraw a file from a slot of a register record before submission |
| POST | `/registers/{register_key}/records/{record_id}/submit` | submitRegisterRecord | Submit for review (Entry holder) |
| POST | `/registers/{register_key}/records/{record_id}/transfer` | transferRegisterRecord | Move a permit draft to a qualified entry holder (Q221) |
| POST | `/registers/{register_key}/records/{record_id}/triage` | triageRegisterRecord | One intake-triage decision on a record (Issue Log, Change Control) (0.15.240) (step-up) |
| GET | `/registers/{register_key}/records/{record_id}/versions` | listRegisterRecordVersions | All versions of the logical record, newest first |
| POST | `/registers/{register_key}/records/{record_id}/versions` | createRegisterRecordVersion | New version of an approved record (state `entry`) |
| POST | `/registers/{register_key}/records/{record_id}/void` | voidRegisterRecord | Void a record (never hard-deleted) (step-up) |
| POST | `/registers/{register_key}/sections` | createRegisterSection | Add a section to a register form |
| PATCH | `/registers/{register_key}/sections/{section_id}` | updateRegisterSection | Rename or reorder a section (its columns follow a rename) |
| DELETE | `/registers/{register_key}/sections/{section_id}` | deleteRegisterSection | Delete a section (only when it holds no column; 409 `section_not_empty`) |
| GET | `/registers/{register_key}/{entity_id}/related` | listRelatedRecords | The records linked to a register record, in both directions (0.15.224) |
| GET | `/reports/company-score` | getCompanyScoreRanking | Company score ranking (computed on read) |
| POST | `/reports/company-score/freeze` | freezeCompanyScore | Freeze the score of every active company as one month |
| GET | `/reports/company-score/history` | getCompanyScoreHistoryOfMonth | The ranking as frozen for one month |
| GET | `/reports/contractor-performance` | getContractorPerformance | Contractor performance (computed, read only) |
| GET | `/reports/contractors-completeness` | getContractorsCompletenessReport | Contractors data to complete (Q142, Q110) |
| GET | `/reports/gecol-hlc-counts` | getGecolHlcCounts | Counts of the GECOL, HLC and Procurement records (read only, admin) |
| GET | `/reports/team-scope-mismatch` | getTeamScopeMismatchReport | Running Procurement orders that no longer match their team, contract or site (Q145) |
| GET | `/structure-proposals` | listStructureProposals | Structure proposals (System Admin or a delegate of fields.edit) |
| POST | `/structure-proposals` | createStructureProposal | Make a structure proposal from rows (nothing is written to the register) |
| POST | `/structure-proposals/upload` | uploadStructureProposal | Upload a modified register template (its Structure sheet becomes a proposal) |
| GET | `/structure-proposals/{id}` | getStructureProposal | One structure proposal |
| POST | `/structure-proposals/{id}/decision` | decideStructureProposal | Approve (System Admin, step-up) or reject (a note is needed) |
| GET | `/structure-proposals/{id}/differences` | downloadStructureProposalDifferences | The differences of a proposal as an .xlsx (an audited download in the category templates) |
| POST | `/structure-proposals/{id}/revert` | revertStructureProposal | Make the opposite proposal of an applied one (it goes through the same approval) |
| GET | `/warranty-dlp/default-months` | lookupWarrantyDefaultMonths | The default months for a site and contractor (0.15.1366) |

## reports

| Method | Path | Operation | Summary |
|---|---|---|---|
| GET | `/bi/datasets` | getBiDatasets | The datasets of the BI feed (0.15.1702) |
| GET | `/bi/datasets/{key}` | getBiDatasetRows | One page of a BI dataset (0.15.1702) |
| GET | `/plan-freezes` | listPlanFreezes | Frozen plans (0.15.480) |
| POST | `/plan-freezes` | createPlanFreeze | Freeze the plan now (0.15.480) |
| DELETE | `/plan-freezes/{freeze_id}` | hidePlanFreeze | Hide a frozen plan (0.15.480) |
| GET | `/plan-freezes/{freeze_id}/report` | getPlanFreezeReport | Variance of what was done against a frozen plan (0.15.480) |
| GET | `/reports/data-quality` | getDataQualityReport | The read-only Data quality report (0.15.538) |

## roles

| Method | Path | Operation | Summary |
|---|---|---|---|
| GET | `/roles` | listRoles | Roles (flat list) |
| POST | `/roles` | createRole | Create a role (admin) (step-up) |
| GET | `/roles/{role_id}` | getRole | One role |
| PATCH | `/roles/{role_id}` | updateRole | Rename, change defaults, or deactivate a role (never deleted while assigned) (step-up) |

## saved-views

| Method | Path | Operation | Summary |
|---|---|---|---|
| GET | `/me/default-views` | getDefaultViews | The caller's default saved view per screen (0.15.582) |
| GET | `/me/drafts` | listMyDrafts | My server-side drafts, newest first, without their content (0.12.12, Q115) |
| GET | `/me/drafts/{draft_key}` | getMyDraft | One of my drafts with its content (0.12.12, Q115) |
| PUT | `/me/drafts/{draft_key}` | saveMyDraft | Save a draft of unsaved input (autosave) (0.12.12, Q115) |
| DELETE | `/me/drafts/{draft_key}` | discardMyDraft | Discard a draft (after a save, or when the user chooses not to restore it) (0.12.12) |
| GET | `/me/home-pins` | getHomePins | The caller's pinned home views (0.15.245) |
| GET | `/saved-views` | listSavedViews | Saved views of a list screen that the caller may see (0.12.12, P10, Q117) |
| POST | `/saved-views` | createSavedView | Save the current filters, columns and sort as a view (0.12.12) |
| GET | `/saved-views/filter-fields` | listFilterFields | The filter fields of a list screen the caller may filter on (0.15.31, F3) |
| GET | `/saved-views/filter-fields/{field}/values` | listFilterFieldValues | Search the values of an enum filter field on the server (0.15.49) |
| POST | `/saved-views/import` | importSavedViews | First use of a screen, hand over the views the browser kept locally (0.12.12) |
| GET | `/saved-views/{view_id}` | getSavedView | One saved view (0.12.12) |
| PATCH | `/saved-views/{view_id}` | updateSavedView | Change a view (name, filters, columns, sort, audience) (0.12.12) |
| POST | `/saved-views/{view_id}/clear-default` | clearDefaultSavedView | Clear my default view of a screen (0.15.582) |
| POST | `/saved-views/{view_id}/deactivate` | deactivateSavedView | Deactivate a view; it is never deleted (0.12.12) |
| POST | `/saved-views/{view_id}/pin` | pinSavedViewHome | Pin a saved view as a card on the home dashboard (0.15.245) |
| POST | `/saved-views/{view_id}/restore` | restoreSavedView | Restore a deactivated view (0.12.12) |
| POST | `/saved-views/{view_id}/set-default` | setDefaultSavedView | Make a saved view my default for its screen (0.15.582) |
| POST | `/saved-views/{view_id}/transfer` | transferSavedView | Hand a shared view to another owner (0.12.12, Q117) |
| POST | `/saved-views/{view_id}/unpin` | unpinSavedViewHome | Unpin a saved view from the home dashboard (0.15.245) |
| GET | `/saved-views/{view_id}/versions` | listSavedViewVersions | Every version of a view, newest first (0.12.12) |

## search

| Method | Path | Operation | Summary |
|---|---|---|---|
| GET | `/search` | globalSearch | Global search across sites, registers, documents, meetings, people and contractors (0.15.19, F4) |
| POST | `/search/site-ids` | lookupSiteIds | Many Site IDs at once, found and not found (0.15.19, F4) |

## security

| Method | Path | Operation | Summary |
|---|---|---|---|
| GET | `/admin/security-alerts` | listSecurityAlerts | Security alerts (newest first; `page.total` counts the matching alerts) |
| POST | `/admin/security-alerts/{alert_id}/ack` | ackSecurityAlert | Acknowledge an open alert with a note (System Admins only; audited) |
| GET | `/admin/sessions` | listAdminSessions | Online now, for the logs screens (device, sign-in method, MFA) |
| POST | `/admin/sessions/{session_id}/end` | endAdminSession | End one session (same rules as `POST /sessions/{session_id}/revoke`) (step-up) |
| GET | `/security-log` | listSecurityLog | Sign-in and security log (append-only; no write endpoint exists) |
| POST | `/security-log/exports` | exportSecurityLog | Export the filtered security log as CSV (job; the export is itself audited) |
| GET | `/security-log/exports/{export_id}/download` | downloadSecurityLogExport | Download a finished security log export (CSV; only the person who started it; audited) |
| GET | `/security-log/integrity` | getSecurityLogIntegrity | Verify the hash chain of the security log (System Admins only) |
| GET | `/sessions/active` | listActiveSessions | Who is online now |
| POST | `/sessions/{session_id}/revoke` | revokeSession | End one session (step-up) |
| POST | `/users/{user_id}/sessions/revoke` | revokeUserSessions | End all sessions of a user (step-up) |

## settings

| Method | Path | Operation | Summary |
|---|---|---|---|
| POST | `/inbound/{code}` | receiveInbound | Signed inbound push that opens one entry draft (public, signed) |
| POST | `/link-proposals/{proposal_id}/apply` | applyLinkProposal | Make the proposed new version (0.15.488) |
| POST | `/link-proposals/{proposal_id}/dismiss` | dismissLinkProposal | Dismiss a proposed update (0.15.488) |
| GET | `/me/link-proposals` | getLinkProposals | The caller's proposed updates from link triggers (0.15.488) |
| GET | `/settings` | listSettings | Settings visible to the caller (admin sees all keys) |
| GET | `/settings/access-explanation` | getAccessExplanation | Why a user holds a (module, action) grant (0.15.899) |
| GET | `/settings/access-review` | getAccessReview | Who can use a module, with which actions (System Admin only) (0.15.899) |
| GET | `/settings/advanced-ops` | getAdvancedOpsSettings | The advanced operations setting (GAP2-06..09, 9120) |
| PUT | `/settings/advanced-ops` | setAdvancedOpsSettings | Save the advanced operations setting (reason, If-Match, audited) |
| GET | `/settings/alert-rules` | getAlertRules | The alert rules and the closed catalogues of the form |
| POST | `/settings/alert-rules` | createAlertRule | Create an alert rule |
| GET | `/settings/alert-rules/link-orphans` | getLinkOrphans | The register links that leave records dangling, with example ids (0.15.510) |
| GET | `/settings/alert-rules/runs` | getAlertRuleRuns | The last runs of the alert rules, run by the system (0.15.473) |
| PUT | `/settings/alert-rules/{id}` | updateAlertRule | Update an alert rule |
| GET | `/settings/alert-rules/{id}/dry-run` | getAlertRuleDryRun | What an alert rule would send now, nothing is sent (0.15.1478) |
| GET | `/settings/alert-rules/{id}/log` | getAlertRuleLog | The log of one alert rule (0.15.1478) |
| GET | `/settings/api-tokens` | getApiTokenSetting | The API token setting (System Admin only) (0.15.731) |
| PUT | `/settings/api-tokens` | setApiTokenSetting | Turn API tokens on or off and set the limits (System Admin, reason, step-up, If-Match, audited) (0.15.731) (step-up) |
| GET | `/settings/bi-feed` | getBiFeedSetting | The BI feed setting (0.15.1702) |
| PUT | `/settings/bi-feed` | putBiFeedSetting | Change the BI feed setting (0.15.1702) |
| GET | `/settings/calendars` | listCalendars | Work calendars with weekend days and holidays |
| GET | `/settings/capacity-plan` | getCapacityPlanSettings | The capacity planning settings (skills, crews, efforts) (0.15.595) |
| PUT | `/settings/capacity-plan` | setCapacityPlanSettings | Set the capacity planning settings (reason, step-up, If-Match, audited) (0.15.595) (step-up) |
| GET | `/settings/change-log` | getSettingsChangeLog | Change log of the Dashboard settings or the Goals settings (0.15.433) |
| GET | `/settings/company-document-types` | getCompanyDocumentTypes | Document types of the companies (label EN/AR, required for company types, alert lead days) |
| PUT | `/settings/company-document-types` | setCompanyDocumentTypes | Save the document types (reason, If-Match, audited) |
| GET | `/settings/company-onboarding-items` | getCompanyOnboardingItems | The onboarding checklist items of the companies (label EN/AR, the company types each applies to) |
| PUT | `/settings/company-onboarding-items` | setCompanyOnboardingItems | Save the checklist items (reason, If-Match, audited) |
| GET | `/settings/company-score` | getCompanyScoreSettings | Weights, adjustment bound and delay ceiling of the company score |
| PUT | `/settings/company-score` | setCompanyScoreSettings | Save the settings (reason, If-Match, audited) |
| GET | `/settings/company-score/custom-factors` | getCompanyScoreCustomFactors | Custom score factors and the measures they may read |
| PUT | `/settings/company-score/custom-factors` | setCompanyScoreCustomFactors | Save the custom factors (reason, If-Match, audited) |
| GET | `/settings/contractor-performance` | getContractorPerformanceThresholds | Thresholds of the contractor performance view |
| PUT | `/settings/contractor-performance` | setContractorPerformanceThresholds | Save the thresholds (reason, If-Match, audited) |
| GET | `/settings/contractor-rules` | getContractorRules | Contractor rules (certificate alert lead time, alert roles, CW Delivery Model, internal team types, closed order statuses) |
| PUT | `/settings/contractor-rules` | setContractorRules | Save the contractor rules (reason, If-Match, audited) (step-up) |
| GET | `/settings/daily-plan` | getDailyPlanSettings | Settings > My Work > Daily Plan |
| PUT | `/settings/daily-plan` | setDailyPlanSettings | Set the Daily Plan settings |
| GET | `/settings/dashboard` | getDashboardSettings | The dashboard settings, targets, KPI thresholds and cards per tab (0.15.24) |
| PUT | `/settings/dashboard` | setDashboardSettings | Save the dashboard settings (reason, If-Match, audited, versioned) |
| GET | `/settings/dashboard-finance-readers` | getDashboardFinanceReaders | Who sees the restricted financial summary card of the dashboard (0.15.206) |
| PUT | `/settings/dashboard-finance-readers` | setDashboardFinanceReaders | Switch the financial summary on or off and choose its roles (reason, step-up, If-Match, audited) (0.15.206) (step-up) |
| GET | `/settings/dashboard-target-policy` | getDashboardTargetPolicy | Whether the typed dashboard targets may override the derived ones (0.15.367) |
| PUT | `/settings/dashboard-target-policy` | setDashboardTargetPolicy | Turn the manual target override on or off (reason, step-up, If-Match, audited) (step-up) |
| GET | `/settings/dashboard/curve-source` | getCurveSource | Where the dashboard progress curve reads its figures (0.15.1190) |
| PUT | `/settings/dashboard/curve-source` | setCurveSource | Save where the dashboard progress curve reads its figures (reason, If-Match, audited) |
| GET | `/settings/dashboard/custom-widgets` | getCustomWidgets | The custom metric widgets of the dashboard (0.15.594) |
| PUT | `/settings/dashboard/custom-widgets` | setCustomWidgets | Save the custom metric widgets (reason, If-Match, audited) |
| GET | `/settings/dashboard/flow` | getDashboardFlowSettings | Flow metrics configuration (0.15.1379) |
| PUT | `/settings/dashboard/flow` | setDashboardFlowSettings | Save Flow metrics configuration (0.15.1379) |
| GET | `/settings/dashboard/forecast-method` | getForecastMethod | The method of the dashboard forecast (0.15.474) |
| PUT | `/settings/dashboard/forecast-method` | setForecastMethod | Save the method of the dashboard forecast (reason, If-Match, audited) |
| GET | `/settings/dashboard/forecast-window` | getForecastWindow | The number of weeks the dashboard forecast averages (0.15.431) |
| PUT | `/settings/dashboard/forecast-window` | setForecastWindow | Save the number of weeks the dashboard forecast averages (reason, If-Match, audited) |
| GET | `/settings/dashboard/health-bands` | getHealthBands | The health index bands, green and amber (0.15.435) |
| PUT | `/settings/dashboard/health-bands` | setHealthBands | Save the health index bands (reason, If-Match, audited) |
| GET | `/settings/dashboard/progress-rag` | getProgressRag | Green and amber thresholds of the progress figures (0.15.432) |
| PUT | `/settings/dashboard/progress-rag` | setProgressRag | Save the thresholds of the progress figures (reason, If-Match, audited) |
| GET | `/settings/dashboard/site-complexity-weighting` | getSiteComplexityWeighting | The site-complexity weighting switch (0.15.4682) |
| PUT | `/settings/dashboard/site-complexity-weighting` | setSiteComplexityWeighting | Switch the site-complexity weighting on or off (reason, If-Match, audited) |
| GET | `/settings/dashboard/snapshot-schedule` | getSnapshotSchedule | The weekday of the weekly dashboard snapshot (0.15.430) |
| PUT | `/settings/dashboard/snapshot-schedule` | setSnapshotSchedule | Save the weekday of the weekly dashboard snapshot (reason, If-Match, audited) |
| GET | `/settings/dashboard/tab-activities` | getTabActivities | The Project Status activities of the CW and TE dashboard tabs (0.15.1220) |
| PUT | `/settings/dashboard/tab-activities` | setTabActivities | Save the activities of the CW and TE dashboard tabs (reason, If-Match, audited) |
| GET | `/settings/data-quality` | getDataQualitySettings | The Data quality report settings (0.15.538) |
| PUT | `/settings/data-quality` | setDataQualitySettings | Set the Data quality report settings (reason, step-up, If-Match, audited) (0.15.538) (step-up) |
| GET | `/settings/data-reset` | getDataReset | Project data reset (System Admin only) |
| GET | `/settings/data-reset/narrow-options` | getDataResetNarrowOptions | What the reset picker offers for narrowing (System Admin only) |
| GET | `/settings/data-reset/plan` | getDataResetPlan | Dry run of a chosen scope (System Admin only) |
| POST | `/settings/data-reset/requests` | requestDataReset | Request the project data reset (first System Admin) (step-up) |
| GET | `/settings/data-reset/requests/{request_id}` | getDataResetRequest | One data reset request (progress and result) |
| POST | `/settings/data-reset/requests/{request_id}/approve` | approveDataReset | Approve the request (a second, different System Admin) (step-up) |
| POST | `/settings/data-reset/requests/{request_id}/archive` | makeDataResetArchive | Make the archive of an approved reset request (async) (step-up) |
| GET | `/settings/data-reset/requests/{request_id}/archive/download` | downloadDataResetArchive | Download the archive zip of a reset request (step-up) |
| POST | `/settings/data-reset/requests/{request_id}/cancel` | cancelDataReset | Cancel the request (either System Admin) (step-up) |
| POST | `/settings/data-reset/requests/{request_id}/retry-files` | retryDataResetFiles | Move the files still pending after a reset (the database part never runs again) (step-up) |
| POST | `/settings/data-reset/requests/{request_id}/run` | runDataReset | Start the approved reset (the requester or the approver) (step-up) |
| PUT | `/settings/data-reset/settings` | setDataResetSettings | The request expiry and the backup window of the data reset (step-up) |
| GET | `/settings/derive-rules` | getDeriveRules | The cross-register derive rules (0.15.260) |
| PUT | `/settings/derive-rules` | setDeriveRules | Save the cross-register derive rules (reason, If-Match, audited) |
| GET | `/settings/dlp` | getDlpSettings | Defects Liability Period months (CW and TE) with history |
| POST | `/settings/dlp/versions` | publishDlpVersion | Publish a new DLP version (`dlp.months.cw`, `dlp.months.te`) (step-up) |
| GET | `/settings/document-marks` | getDocumentMarksSetting | Document types that need a signed copy and a stamped copy |
| PUT | `/settings/document-marks/{code}` | setDocumentTypeMarks | Set whether one document type needs a signed copy and a stamped copy |
| GET | `/settings/documents-qc` | getDocumentsQcSettings | Documents and QC settings (Q229, Q232) and the scope of the virus scan (Q195) |
| PUT | `/settings/documents-qc` | setDocumentsQcSettings | Set the documents and QC settings |
| GET | `/settings/download-locks` | getDownloadLocks | The download lock categories, templates, uploaded files, generated documents (0.15.193) |
| PUT | `/settings/download-locks` | setDownloadLocks | Turn the download locks on or off (System Admin, reason, step-up, If-Match, audited) (0.15.193) (step-up) |
| GET | `/settings/duplicate-rows` | getDuplicateRowsSettings | How a record that is in an upload file twice is treated (imports.duplicate_rows) |
| PUT | `/settings/duplicate-rows` | setDuplicateRowsSettings | Change how a duplicate row in a file is treated (reason, If-Match, audited) |
| GET | `/settings/expiry-radar` | getExpiryRadarSetting | Expiry radar setting (0.15.640) |
| PUT | `/settings/expiry-radar` | setExpiryRadarSetting | Save the expiry radar (0.15.640) |
| GET | `/settings/field-forms` | getFieldForms | The field form kinds (0.15.1496) |
| PUT | `/settings/field-forms` | setFieldForms | Set the field form kinds (reason, step-up, If-Match, audited) (0.15.1496) (step-up) |
| GET | `/settings/file-limits` | getFileLimits | The files and exports limits (0.15.2771) |
| PUT | `/settings/file-limits` | setFileLimits | Save the files and exports limits (reason, If-Match, audited) |
| GET | `/settings/finance-budgets` | getFinanceBudgets | The planned budgets (0.15.673) |
| PUT | `/settings/finance-budgets` | setFinanceBudgets | Save the planned budgets (reason, If-Match, audited) |
| GET | `/settings/gecol-order-warnings` | getGecolOrderWarnings | The order warnings of the GECOL register (Q151) |
| PUT | `/settings/gecol-order-warnings` | setGecolOrderWarnings | Save the GECOL order warnings (reason, If-Match, audited) |
| GET | `/settings/goals` | getGoals | The goals and the catalogue of milestone tasks and regions (0.15.160) |
| PUT | `/settings/goals` | setGoals | Save the goals (reason, If-Match, audited, versioned) |
| GET | `/settings/guest-access` | getGuestAccess | The guest access setting (System Admin only) (0.15.730) |
| PUT | `/settings/guest-access` | setGuestAccess | Turn guest access on or off and set its limits (System Admin, reason, step-up, If-Match, audited) (0.15.730) (step-up) |
| GET | `/settings/historical-waiver` | getHistoricalWaiver | The one-time historical-load document waiver (Q462) |
| PUT | `/settings/historical-waiver` | setHistoricalWaiver | Open or close the historical-load waiver (System Admin only) (step-up) |
| GET | `/settings/identity` | getUiIdentity | The organization default UI design and whether users may choose their own (0.15.41) |
| PUT | `/settings/identity` | setUiIdentity | Set the default design and the personal choice (reason, step-up, If-Match, audited) (0.15.41) (step-up) |
| PUT | `/settings/identity/logo` | putUiLogo | Upload the workspace logo (reason, step-up, If-Match, audited) (0.15.107) (step-up) |
| PATCH | `/settings/identity/logo` | setUiLogoEnabled | Show or hide the workspace logo (reason, step-up, If-Match, audited) (0.15.107) (step-up) |
| PATCH | `/settings/identity/logo/display` | setUiLogoDisplay | Where the logo shows outside the app, the sign-in pages and the browser tab icon (reason, step-up, If-Match, audited) (0.15.232) (step-up) |
| PUT | `/settings/identity/product-name` | setUiProductName | Change the product name shown in the browser tab title and the app manifest (reason, step-up, If-Match, audited) (0.15.920) (step-up) |
| GET | `/settings/idle-task-alert` | getIdleTaskAlertSetting | Idle-task alert setting |
| PUT | `/settings/idle-task-alert` | setIdleTaskAlertSetting | Set the idle days that alert the lead (default 2 working days) |
| GET | `/settings/imports/match` | getImportsMatch | The score thresholds of the data intake match engine (imports.match) |
| PUT | `/settings/imports/match` | setImportsMatch | Change the thresholds (reason, If-Match, audited) |
| POST | `/settings/imports/match/test` | testImportsMatch | Try written names against the match engine (writes nothing) |
| GET | `/settings/imports/merge` | getImportsMerge | Who may merge duplicate sites (imports.merge) |
| PUT | `/settings/imports/merge` | setImportsMerge | Change who may merge duplicate sites (reason, If-Match, audited) |
| GET | `/settings/imports/upload-policy` | getImportsUploadPolicy | The upload policy of the imports (imports.upload_policy) |
| PUT | `/settings/imports/upload-policy` | setImportsUploadPolicy | Change the upload policy (reason, If-Match, audited) |
| GET | `/settings/integrations/inbound` | getInbound | Inbound sources, keys and today counts (0.15.4084) |
| POST | `/settings/integrations/inbound/keys/{keyId}/revoke` | revokeInboundKey | Revoke a signing key (a source left without a key is switched off) |
| POST | `/settings/integrations/inbound/requests/{id}/retry` | retryInboundRequest | Retry a failed request by hand |
| POST | `/settings/integrations/inbound/sources` | createInboundSource | Add an inbound source (off and in dry run) |
| PUT | `/settings/integrations/inbound/sources/{id}` | updateInboundSource | Change an inbound source (If-Match is the rev) |
| POST | `/settings/integrations/inbound/sources/{id}/archive` | archiveInboundSource | Archive a source (hidden, never deleted, switched off) |
| POST | `/settings/integrations/inbound/sources/{id}/keys` | addInboundKey | Create a signing key (the secret is shown once) |
| POST | `/settings/integrations/inbound/sources/{id}/preview` | previewInboundSource | Test button: map a sample body, write nothing |
| GET | `/settings/integrations/inbound/sources/{id}/requests` | listInboundRequests | The request log of a source (accepted and rejected, latest 100) |
| GET | `/settings/integrations/outbound` | getOutbound | Outbound notifications, the switch and the destinations (0.15.475) |
| GET | `/settings/integrations/outbound/deliveries` | listOutboundDeliveries | The latest 100 deliveries (the log) |
| POST | `/settings/integrations/outbound/destinations` | createOutboundDestination | Add a destination (reason, audited) |
| PUT | `/settings/integrations/outbound/destinations/{id}` | updateOutboundDestination | Change a destination (reason, audited) |
| POST | `/settings/integrations/outbound/destinations/{id}/archive` | archiveOutboundDestination | Archive a destination (hidden, never deleted) |
| PUT | `/settings/integrations/outbound/enabled` | setOutboundEnabled | Turn outbound sending on or off (reason, If-Match, audited) |
| GET | `/settings/issue-task-map` | listIssueTaskMap | Task code to issue category and blocker reason (editable map) |
| PUT | `/settings/issue-task-map/{task_code}` | saveIssueTaskMap | Set the issue category and blocker reason of a task code |
| GET | `/settings/job-registry` | getJobRegistry | The scheduler registry (0.15.1097) |
| PUT | `/settings/job-registry` | setJobRegistry | Switch a scheduled job on or off (System Admin, reason, If-Match, audited) |
| GET | `/settings/kanban-wip` | getKanbanWip | The WIP limits of the sites board (kanban.wip_limits) |
| PUT | `/settings/kanban-wip` | setKanbanWip | Change the WIP limits of the sites board (reason, If-Match, audited) |
| GET | `/settings/library-archive` | getLibraryArchiveSetting | Settings > Documents > Archive (visible cards and their order, default columns, bulk zip limit) |
| PUT | `/settings/library-archive` | setLibraryArchiveSetting | Set the Archive cards, default columns and zip limit |
| GET | `/settings/link-fills` | getLinkFills | The fill rules of the register links, with the declared links and the fields to pick from |
| PUT | `/settings/link-fills` | setLinkFills | Save link fill rules (reason, If-Match, audited) |
| GET | `/settings/link-triggers` | getLinkTriggers | The link triggers and the declared links with their copyable fields (0.15.488) |
| POST | `/settings/link-triggers` | createLinkTrigger | Declare a link trigger (0.15.488) |
| PUT | `/settings/link-triggers/{trigger_id}` | updateLinkTrigger | Change or switch a link trigger (0.15.488) |
| POST | `/settings/link-triggers/{trigger_id}/preview` | previewLinkTrigger | Dry run of a link trigger (0.15.488) |
| GET | `/settings/log-retention` | getLogRetention | Retention of the System Log and the security log |
| PUT | `/settings/log-retention` | setLogRetention | Set the retention days of the System Log and the security log (step-up) |
| GET | `/settings/login-page` | getLoginPage | The sign-in page settings (announcement, animation, default language, support links) (0.15.97) |
| PUT | `/settings/login-page` | setLoginPage | Set the sign-in page settings (reason, step-up, If-Match, audited) (0.15.97) (step-up) |
| GET | `/settings/login-page/background/{slot}` | getLoginPageBackground | A background image of the sign-in page (no session) (0.15.828) |
| PUT | `/settings/login-page/background/{slot}` | putLoginPageBackground | Upload a background image into a slot (reason, step-up, audited) (0.15.828) (step-up) |
| PATCH | `/settings/login-page/background/{slot}` | setLoginPageBackgroundEnabled | Show or hide a background image (reason, step-up, audited) (0.15.828) (step-up) |
| GET | `/settings/login-page/public` | getLoginPagePublic | The public sign-in page config (no session) (0.15.97) |
| GET | `/settings/mail-notification-kinds` | getMailNotificationKinds | The notification kinds that are also sent by mail (Q441) |
| PUT | `/settings/mail-notification-kinds` | setMailNotificationKinds | Save the mail notification kinds (System Admin, step-up, reason, If-Match, audited) (step-up) |
| GET | `/settings/mail-policy` | getMailPolicy | The mail policy (0.15.261) |
| PUT | `/settings/mail-policy` | setMailPolicy | Save the mail policy (System Admin, step-up, reason, If-Match, audited) (step-up) |
| GET | `/settings/marketplace/approvals` | getMarketplaceApprovals | The approval settings of the App Marketplace (0.15.5073) |
| PUT | `/settings/marketplace/approvals` | putMarketplaceApprovals | Save the approval settings (System Admin; reason, If-Match, audited) |
| GET | `/settings/marketplace/releases` | listMarketplaceReleases | The release records of the App Marketplace parts (0.15.5073) |
| POST | `/settings/marketplace/releases` | recordMarketplaceRelease | Record a release with its fingerprint and scan result (System Admin; reason, audited) |
| PUT | `/settings/marketplace/releases/{id}/enabled` | setMarketplaceReleaseEnabled | Enable or disable a release (System Admin; reason, If-Match, compatibility-checked, audited) |
| GET | `/settings/marketplace/requests` | listMarketplaceRequests | The change requests of the App Marketplace (0.15.5073) |
| POST | `/settings/marketplace/requests` | createMarketplaceRequest | Ask for a part to be installed, removed, suspended, resumed or rolled back |
| POST | `/settings/marketplace/requests/{id}/apply` | applyMarketplaceRequest | Apply an approved request (System Admin, not the requester; If-Match, audited) |
| PUT | `/settings/marketplace/requests/{id}/decision` | decideMarketplaceRequest | Approve or decline an open request (System Admin, not the requester; reason, If-Match, audited) |
| POST | `/settings/marketplace/requests/{id}/withdraw` | withdrawMarketplaceRequest | The requester withdraws an open request |
| GET | `/settings/nav-layout` | getNavLayout | The shared layout of the side menu |
| PUT | `/settings/nav-layout` | setNavLayout | Save the layout of the side menu, or return to the default (reason, If-Match, audited) |
| GET | `/settings/new-device-code` | getNewDeviceCode | The new-device email code setting (System Admin only) (0.15.192) |
| PUT | `/settings/new-device-code` | setNewDeviceCode | Turn the new-device email code on or off (System Admin, reason, step-up, If-Match, audited) (0.15.192) (step-up) |
| POST | `/settings/new-device-code/bypass` | bypassNewDeviceCode | Let one account sign in once from any browser without the code (System Admin, reason, step-up, audited) (0.15.192) (step-up) |
| GET | `/settings/notification-policy` | getNotificationPolicy | Notification policy (switch, timezone, digest, thresholds, type by recipient matrix) |
| PUT | `/settings/notification-policy` | setNotificationPolicy | Replace the notification policy (step-up) |
| GET | `/settings/notification-policy/catalogue` | listNotificationTypes | Notification types the policy matrix can govern (system-defined, read-only) |
| GET | `/settings/notifications-module` | getNotificationsModule | The unified notifications switch (ENG-24, off by default) |
| PUT | `/settings/notifications-module` | setNotificationsModule | Turn the unified notifications module on or off (System Admin only) (step-up) |
| GET | `/settings/ops-limits` | getOpsLimits | The operational limits, with the value in force and the default of each (0.15.312) |
| PUT | `/settings/ops-limits` | setOpsLimits | Change the operational limits (System Admin, reason, step-up, If-Match, audited) (0.15.312) (step-up) |
| GET | `/settings/partial-credit` | getPartialCredit | Partial credit for in-progress tasks |
| PUT | `/settings/partial-credit` | putPartialCredit | Set partial credit for in-progress tasks |
| GET | `/settings/party-type-map` | getPartyTypeMap | The Company Type to party type conversion (Settings-managed, LS-5) |
| PUT | `/settings/party-type-map` | setPartyTypeMap | Save the Company Type to party type conversion (reason, If-Match, audited) |
| GET | `/settings/passkeys` | getPasskeys | The passkey setting (0.15.194) |
| PUT | `/settings/passkeys` | setPasskeys | Turn passkeys on or off (System Admin, reason, step-up, If-Match, audited) (0.15.194) (step-up) |
| GET | `/settings/pm-schedules` | getPmSchedules | The preventive-maintenance schedules the caller may see (0.15.161) |
| PUT | `/settings/pm-schedules` | setPmSchedules | Save the schedules (reason, If-Match, audited, versioned) |
| GET | `/settings/register-links` | listRegisterLinkCatalogue | The catalogue of the links between registers |
| PUT | `/settings/register-links` | saveRegisterLinkCatalogue | Save the catalogue (the whole list) |
| GET | `/settings/register-rules` | listRegisterRules | The editable rules of the registers and their values |
| PUT | `/settings/register-rules/{register_key}` | setRegisterRules | Change rules of one register |
| GET | `/settings/register-state` | listRegisterStates | Every register with its enabled and locked state (disabled registers included) |
| PUT | `/settings/register-state/{register_key}` | setRegisterState | Enable, disable and lock or unlock a whole register |
| GET | `/settings/registry` | getSettingsRegistry | The settings registry (0.15.1097, read only) |
| GET | `/settings/resolved` | getResolvedSetting | The effective value of one setting key (P-18, 0.15.9152) |
| GET | `/settings/scenario-rules` | listScenarioRules | Scenario applicability rules (Q15, Q3, Q2) |
| PUT | `/settings/scenario-rules` | setScenarioRules | Replace the scenario applicability rules (step-up, reason, If-Match, audited) (step-up) |
| GET | `/settings/schedules` | getSchedules | The hour of the nightly jobs (0.15.2772) |
| PUT | `/settings/schedules` | setSchedules | Save the hour of the nightly jobs (reason, If-Match, audited) |
| POST | `/settings/schedules/run-now` | runScheduleNow | Run a scheduled job now (reason, audited) |
| GET | `/settings/scope-flags` | getScopeFlags | The workflow scope flags (Settings-managed, LS-6) |
| PUT | `/settings/scope-flags` | setScopeFlags | Save the scope flags (reason, If-Match, audited) |
| GET | `/settings/scoped` | listScopedSettings | The rows of one settings list (P-18, 0.15.9152) |
| PUT | `/settings/scoped` | saveScopedSetting | Save one scoped setting value (P-18, 0.15.9152) |
| DELETE | `/settings/scoped` | deleteScopedSetting | Delete one scoped setting value (P-18, 0.15.9152) |
| GET | `/settings/security-alerts` | getSecurityAlertSettings | Thresholds of the security alert rules |
| PUT | `/settings/security-alerts` | setSecurityAlertSettings | Set the thresholds (closed schema, allowed ranges, reason, If-Match; audited with before and after) (step-up) |
| GET | `/settings/security-locks` | getSecurityLocks | The admin lock keys, block public sharing and disable export (0.15.190) |
| PUT | `/settings/security-locks` | setSecurityLocks | Turn the lock keys on or off (System Admin, reason, step-up, If-Match, audited) (0.15.190) (step-up) |
| GET | `/settings/security-pages-access` | getSecurityPagesAccess | May the caller open the security settings pages? (0.15.893) |
| GET | `/settings/security-role-access` | getSecurityRoleAccess | The roles allowed to open the security settings pages (0.15.893) |
| PUT | `/settings/security-role-access` | setSecurityRoleAccess | Set the roles allowed to open the security settings pages (System Admin, reason, step-up, If-Match, audited) (0.15.893) (step-up) |
| GET | `/settings/signin-block` | getSigninBlock | The sign-in block (System Admin only) (0.15.1631) |
| PUT | `/settings/signin-block` | setSigninBlock | Turn the sign-in block on or off (System Admin, reason, step-up, If-Match, audited) (0.15.1631) (step-up) |
| GET | `/settings/signin-block/public` | getSigninBlockPublic | The public sign-in block state (no session) (0.15.1631) |
| POST | `/settings/site-merge` | mergeSites | Merge a duplicate site into the site that stays (reason, audited) |
| GET | `/settings/site-merge/log` | getSiteMergeLog | The log of site merges |
| GET | `/settings/site-merge/preview` | getSiteMergePreview | Preview the merge of a duplicate site into the site that stays (read only) |
| GET | `/settings/sla-master-columns` | listSlaMasterColumns | The 45 SLA sheet columns D:AV and Sham PMIS task of each (Q14) |
| GET | `/settings/sla-rule-sets` | listSlaRuleSets | SLA rule set versions with who, when and why (newest first) |
| POST | `/settings/sla-rule-sets` | createSlaRuleSetDraft | Create the draft rule set (a copy of the version in force) |
| GET | `/settings/sla-rule-sets/{set_id}` | getSlaRuleSet | One version with its rules (per task, with overrides) |
| PATCH | `/settings/sla-rule-sets/{set_id}` | updateSlaRuleSetDraft | Change rules in the draft |
| POST | `/settings/sla-rule-sets/{set_id}/preview` | previewSlaRuleSetPublish | Dry run, how many open tasks would change due date if the draft were applied to them |
| POST | `/settings/sla-rule-sets/{set_id}/publish` | publishSlaRuleSet | Publish the draft as a new SLA version (step-up) |
| GET | `/settings/sla-rules` | listSlaRules | SLA rules with version history |
| GET | `/settings/sla-tasks` | listSlaTasks | Every task with its SLA status (set, no SLA by choice, not decided) |
| PUT | `/settings/sla-tasks/{task_code}/no-sla` | setSlaTaskNoSla | Record or clear the explicit "this task has no SLA" choice |
| GET | `/settings/start-checklist` | getStartChecklist | The project start checklist (0.15.660) |
| GET | `/settings/structural-freeze` | getStructuralFreeze | Structural-change freeze (B9) |
| PUT | `/settings/structural-freeze` | setStructuralFreeze | Set the freeze window (start and end of the window) (step-up) |
| POST | `/settings/structural-freeze/lift` | liftStructuralFreeze | Lift the freeze (System Admin only) (step-up) |
| GET | `/settings/structure-policy` | getStructurePolicy | The rules of structure-change proposals (registers.structure_change) |
| PUT | `/settings/structure-policy` | setStructurePolicy | Change the rules of structure-change proposals (reason, step-up, If-Match, audited) |
| GET | `/settings/support-access` | getSupportAccess | The support access setting (System Admin only) (0.15.191) |
| PUT | `/settings/support-access` | setSupportAccess | Turn support access on or off and set its limits (System Admin, reason, step-up, If-Match, audited) (0.15.191) (step-up) |
| GET | `/settings/system-values/{group}` | getSystemValues | The system values of one group (0.15.2785) |
| PUT | `/settings/system-values/{group}` | setSystemValues | Save system values (reason, If-Match, audited) |
| GET | `/settings/table-display` | getTableDisplaySetting | Defaults of the Display menu of the site-data tables (0.15.68, W8) |
| PUT | `/settings/table-display` | setTableDisplaySetting | Set the defaults of the Display menu (Administration > Settings > Display) |
| GET | `/settings/task-definitions` | listTaskDefinitions | Task definitions (catalogue) with placement in a workflow version |
| GET | `/settings/task-source-rules` | getTaskSourceRules | The task source rules of the registers, with the registers, their fields and the tasks to pick from |
| PUT | `/settings/task-source-rules` | setTaskSourceRules | Save task source rules (reason, If-Match, audited) |
| GET | `/settings/team-scope-match` | getTeamScopeMatch | Team specialization / scope match of Procurement (Q97) |
| PUT | `/settings/team-scope-match` | setTeamScopeMatch | Replace the team specialization / scope match (reason, If-Match, audited) (step-up) |
| GET | `/settings/template-change-notice` | getTemplateChangeNotice | The notice of a new template version (templates.change_notice) |
| PUT | `/settings/template-change-notice` | setTemplateChangeNotice | Change the notice of a new template version (reason, If-Match, audited) |
| GET | `/settings/training-mode` | getTrainingMode | The training mode banner state (0.15.829) |
| PUT | `/settings/training-mode` | setTrainingMode | Turn the training mode banner on or off (System Admin, reason, step-up, If-Match, audited) (0.15.829) (step-up) |
| GET | `/settings/ui-features` | getUiFeaturesSetting | Interface features (avatars, New badge) (0.15.185) |
| PUT | `/settings/ui-features` | setUiFeaturesSetting | Set the interface features (Administration > Settings > Screens > Interface) |
| GET | `/settings/view-log` | getViewLog | The who-viewed log rows (System Admin only) (0.15.899) |
| GET | `/settings/view-log-settings` | getViewLogSettings | Which sensitive reads the who-viewed log records (System Admin only) (0.15.899) |
| PUT | `/settings/view-log-settings` | setViewLogSettings | Set which sensitive reads are recorded (System Admin, reason, step-up, If-Match, audited) (0.15.899) (step-up) |
| GET | `/settings/warehouse-lots` | getWarehouseLots | The warehouse lots option (0.15.3822) |
| PUT | `/settings/warehouse-lots` | setWarehouseLots | Turn the warehouse lots on or off (System Admin, reason, step-up, If-Match, audited) (0.15.3822) (step-up) |
| GET | `/settings/warranty-default-months` | getWarrantyDefaultMonths | The default warranty months by contractor and scope (0.15.1366) |
| PUT | `/settings/warranty-default-months` | setWarrantyDefaultMonths | Save the default warranty months (reason, If-Match, audited) |
| GET | `/settings/weather` | getWeatherConfig | The weather overlay setting (0.15.2770) |
| PUT | `/settings/weather` | setWeatherConfig | Save the weather overlay setting (reason, If-Match, audited) |
| GET | `/settings/weight-sets` | listWeightSets | Weight sets (Project Status, health index, delay attribution), also the version history |
| POST | `/settings/weight-sets` | createWeightSetDraft | Create a draft weight set (a copy of the set in force, or of an older one) |
| GET | `/settings/weight-sets/{set_id}` | getWeightSet | One weight set version with its activities and items |
| PUT | `/settings/weight-sets/{set_id}` | replaceWeightSetDraft | Replace the activities and items of a draft |
| POST | `/settings/weight-sets/{set_id}/preview` | previewWeightSetPublish | Check the 100% rule and show the effect of the draft on current progress |
| POST | `/settings/weight-sets/{set_id}/publish` | publishWeightSet | Publish the draft as a new weight set version (step-up) |
| GET | `/settings/wiki-pages` | getWikiPagesSettings | The wiki section switch (0.15.8066, migration 8066) |
| PUT | `/settings/wiki-pages` | setWikiPagesSettings | Switch the wiki section (reason, If-Match, audited, step-up) |
| GET | `/site-master/columns` | listSiteMasterColumns | Every Site Master column with its display order, band, group, type, list, source, menus and protection (0.15.43, Workflow Studio S2) |
| POST | `/site-master/columns` | createSiteMasterColumn | Add a Site Master column after any column (0.15.43, Workflow Studio S2) (step-up) |
| GET | `/site-master/columns/{ord}` | getSiteMasterColumn | One Site Master column with its usage (0.15.43, Workflow Studio S2) |
| PATCH | `/site-master/columns/{ord}` | updateSiteMasterColumn | Rename, retype, change the list, band, group or place of a Site Master column (0.15.43, Workflow Studio S2) (step-up) |
| DELETE | `/site-master/columns/{ord}` | deleteSiteMasterColumn | Delete an added Site Master column that never held a value (0.15.43, Workflow Studio S2) (step-up) |
| POST | `/site-master/columns/{ord}/deactivate` | deactivateSiteMasterColumn | Deactivate a Site Master column (0.15.43, Workflow Studio S2) (step-up) |
| POST | `/site-master/columns/{ord}/reactivate` | reactivateSiteMasterColumn | Reactivate a deactivated Site Master column (0.15.43, Workflow Studio S2) (step-up) |
| PATCH | `/site-master/columns/{ord}/sections` | setSiteMasterColumnSections | Replace the Site Master menus of one Master column (0.15.21, F15) |
| POST | `/site-master/columns/{ord}/type-preview` | previewSiteMasterColumnType | Preview the values that would not convert to another type or list (0.15.43, Workflow Studio S2) |
| GET | `/ui/assets/{key}` | getUiAsset | The bytes of an enabled identity image (0.15.107) |
| GET | `/ui/public/identity` | getUiPublicIdentity | Which public pages show the logo (no session) (0.15.232) |
| GET | `/ui/public/logo/{purpose}` | getUiPublicLogo | The logo image for the sign-in pages or the tab icon (no session) (0.15.232) |
| GET | `/ui/public/manifest` | getUiPublicManifest | The web app manifest with the product name (no session) (0.15.920) |
| GET | `/ui/public/product-name` | getUiPublicProductName | The product name (no session) (0.15.920) |
| POST | `/vendor-sla/assess` | assessVendorSla | Assess vendor SLA penalties/deductions (GAP2-07) |
| POST | `/vendor-sla/rules` | saveVendorSlaRule | Save a contractor/vendor SLA rule (GAP2-07) |
| GET | `/vendor-sla/scorecards` | listVendorScorecards | List vendor scorecards (GAP2-07) |
| POST | `/vendor-sla/scorecards/generate` | generateVendorScorecard | Generate a periodic vendor scorecard (GAP2-07) |

## sites

| Method | Path | Operation | Summary |
|---|---|---|---|
| GET | `/boards/sites` | getSitesBoard | Sites board by milestone (read only) |
| GET | `/boards/tasks` | getTasksBoard | Tasks board by approval state (read only) |
| GET | `/field-forms/{id}/signature` | getFieldFormSignature | The signature image of a filled field form (0.15.1496) |
| GET | `/site-drafts` | listSiteDrafts | Site drafts of the caller's regions (0.14.0) |
| GET | `/site-drafts/{draft_id}` | getSiteDraft | One site draft (0.14.0) |
| PATCH | `/site-drafts/{draft_id}` | updateSiteDraft | Change a draft in entry (L1, 0.14.0) |
| DELETE | `/site-drafts/{draft_id}` | discardSiteDraft | Discard a draft in entry (0.14.0) |
| POST | `/site-drafts/{draft_id}/decide` | decideSiteDraft | L2 approves or returns a draft (0.14.0) (step-up) |
| POST | `/site-drafts/{draft_id}/submit` | submitSiteDraft | Send a draft to L2 (L1, 0.14.0) (step-up) |
| GET | `/site-master/sections` | getSiteMasterSections | The Site Master menus and the Master columns of each (0.15.21, F15) |
| GET | `/site-master/sites/{site_id}/sources` | getSiteMasterSiteSources | The value and the source of each Master cell of one site (0.15.35, P1 Master) |
| GET | `/site-master/{menu}/rows` | getSiteMasterRows | The grid rows of one Site Master menu, one page at a time (0.15.21, F15) |
| GET | `/sites` | listSites | Sites with filters and the mini rail |
| POST | `/sites` | createSite | Propose a new site (a site draft, 0.14.0, Q460) |
| POST | `/sites/workflow-locks` | setSitesWorkflowLocks | Switch the workflow locks of many sites with one reason (0.15.4) |
| GET | `/sites/{site_id}` | getSite | Site detail with pipeline, gates and cluster progress |
| PATCH | `/sites/{site_id}` | updateSite | Edit the site's custom fields (for example near_airport, Q130) |
| GET | `/sites/{site_id}/admin-edits` | listSiteAdminEdits | Direct admin edits of the site (0.15.7) |
| POST | `/sites/{site_id}/admin-edits` | adminEditSite | Edit site data directly as a System Admin (reason and step-up, 0.15.7) (step-up) |
| GET | `/sites/{site_id}/applicability` | getSiteApplicability | Which tasks of the site apply by scenario, flags and scope exceptions (Q15, Q3, Q2) |
| POST | `/sites/{site_id}/applicability/apply` | applySiteApplicability | Set the site's tasks N/A or applicable again from the rules (step-up, reason, audited) (step-up) |
| POST | `/sites/{site_id}/change-proposals` | proposeSiteChange | Propose a change to site fields that require approval (Q225) and to the identity of the site (Q473) |
| GET | `/sites/{site_id}/field-forms` | listFieldForms | The filled field forms of a site, newest first, at most 100 (0.15.1496) |
| POST | `/sites/{site_id}/field-forms` | submitFieldForm | Fill a field form (0.15.1496) |
| GET | `/sites/{site_id}/gate-events` | listSiteGateEvents | The history of the site's gates, newest first (Q9) |
| POST | `/sites/{site_id}/scope-exceptions` | approveScopeException | Approve a scope exception that enables a task the scenario makes N/A (step-up, reason, audited) (step-up) |
| POST | `/sites/{site_id}/scope-exceptions/{exception_id}/revoke` | revokeScopeException | Revoke a scope exception (step-up, reason, audited; never deleted) (step-up) |
| GET | `/sites/{site_id}/tasks` | listSiteTasks | Task grid of a site, grouped by stage (site's workflow version) |
| PUT | `/sites/{site_id}/workflow-locks` | setSiteWorkflowLocks | Switch the workflow locks of one site (0.15.4) |

## staff-registry

| Method | Path | Operation | Summary |
|---|---|---|---|
| GET | `/staff-registry` | listStaffRegistry | List and search the staff registry (admin view, full rows) |
| POST | `/staff-registry` | createStaffMember | Add a staff member (admin or delegate) (step-up) |
| POST | `/staff-registry/import` | importStaffRegistry | Upload the TPL-STAFF template (creates an import batch) (step-up) |
| GET | `/staff-registry/visibility` | getStaffVisibility | Field-visibility settings for email and phone |
| PUT | `/staff-registry/visibility` | setStaffVisibility | Set who sees email and phone (step-up) |
| GET | `/staff-registry/{employee_id}` | getStaffMember | Hover-card payload for one person |
| PATCH | `/staff-registry/{employee_id}` | updateStaffMember | Edit a row or hide fields for this employee (step-up) |
| POST | `/staff-registry/{employee_id}/deactivate` | deactivateStaffMember | Deactivate (never deleted) (step-up) |
| POST | `/staff-registry/{employee_id}/reactivate` | reactivateStaffMember | Reactivate a row (step-up) |

## status-updates

| Method | Path | Operation | Summary |
|---|---|---|---|
| GET | `/sites/{site_id}/weekly-status-draft` | getSiteWeeklyStatusDraft | Weekly status draft of one site, assembled from current data (0.15.825, B5) |
| GET | `/status-updates` | listStatusUpdates | Weekly status updates (0.4.10, X7) |
| POST | `/status-updates` | createStatusUpdate | Write this week's update (0.4.10, X7) |
| GET | `/status-updates/region-health` | getRegionHealth | Region health of the current week (0.15.241, item 12) |
| PATCH | `/status-updates/{update_id}` | editStatusUpdate | Edit an update (0.4.10, X7) |

## system

| Method | Path | Operation | Summary |
|---|---|---|---|
| GET | `/admin/deployments` | listDeployments | Deployment log (written by the installer and update.sh after migrating; newest first) |
| GET | `/admin/job-runs` | listJobRuns | Job run log (every scheduled job run, newest first) |
| GET | `/admin/log-integrity/runs` | listLogIntegrityRuns | Integrity check runs, newest first (0.12.3, Q171) |
| POST | `/admin/log-integrity/runs` | startLogIntegrityRun | Check a whole chain as a job with progress (System Admin; audited) |
| GET | `/admin/log-integrity/runs/{run_id}` | getLogIntegrityRun | One integrity check run (progress and result) |
| GET | `/admin/mail/outbox` | listMailOutbox | The mail outbox, newest first (no bodies) |
| POST | `/admin/mail/outbox/{mail_id}/retry` | retryMail | Queue a given-up mail again (System Admin; reason; audited as `mail_retry`) |
| GET | `/admin/mail/status` | getMailStatus | Mail delivery status (0.12.3, Q167) |
| POST | `/admin/mail/test` | sendTestMail | Send a test mail to the caller now (System Admin; audited as `mail_test_sent`) |
| POST | `/client-errors` | reportClientError | Report a caught UI error to the System Log (rate-limited) |
| GET | `/health` | getHealth | Health for an external monitor (no session; words only) |
| GET | `/jobs/{job_id}` | getJob | Status of a background job (exports, migrations) |

## system-log

| Method | Path | Operation | Summary |
|---|---|---|---|
| GET | `/system-log` | listSystemLog | System/Error Log (12 months, then purged) |

## tasks

| Method | Path | Operation | Summary |
|---|---|---|---|
| PUT | `/comments/{comment_id}/reactions` | reactToComment | React to a comment (0.15.247, PM item 18) |
| DELETE | `/comments/{comment_id}/reactions` | unreactToComment | Remove the caller's reaction (0.15.247) |
| PUT | `/comments/{comment_id}/resolved` | resolveComment | Mark a comment resolved (0.15.247, PM item 18) |
| DELETE | `/comments/{comment_id}/resolved` | unresolveComment | Open a resolved comment again (0.15.247) |
| GET | `/files/{file_id}/download` | downloadFile | Download a file (audited before streaming) |
| POST | `/overrides/{override_id}/revert` | revertOverride | Revert an admin override (step-up) |
| GET | `/settings/comment-threads` | getCommentThreadSettings | The comment thread settings (0.15.833) |
| PUT | `/settings/comment-threads` | setCommentThreadSettings | Change the comment thread settings (System Admin, reason, step-up, If-Match, audited) (0.15.833) (step-up) |
| GET | `/tasks/{task_id}` | getTask | Task detail (drawer) |
| PATCH | `/tasks/{task_id}` | updateTaskEntry | Save entry data (dates, values, custom fields) at level 1 |
| POST | `/tasks/{task_id}/approve` | approveTask | Final approval (level N) (step-up) |
| GET | `/tasks/{task_id}/checklist` | listTaskChecklist | The checklist of a task (0.15.887, N-067) |
| POST | `/tasks/{task_id}/checklist` | addTaskChecklistItem | Add an item to the checklist of a task (0.15.887, N-067) |
| PATCH | `/tasks/{task_id}/checklist/{item_id}` | setTaskChecklistItem | Tick or untick an item (0.15.887, N-067) |
| DELETE | `/tasks/{task_id}/checklist/{item_id}` | removeTaskChecklistItem | Remove an item from the checklist (0.15.887, N-067) |
| POST | `/tasks/{task_id}/claim` | claimTask | Claim a group-assigned level (any one member) |
| GET | `/tasks/{task_id}/comments` | listTaskComments | Comment thread |
| POST | `/tasks/{task_id}/comments` | addTaskComment | Add a comment (with optional mentions) |
| GET | `/tasks/{task_id}/history` | getTaskHistory | Workflow steps (timeline), including auto-skips and overrides |
| POST | `/tasks/{task_id}/overrides` | createOverride | Admin override on a task (reason and step-up) (step-up) |
| POST | `/tasks/{task_id}/reject` | rejectTask | Return the task one level back, with a note |
| POST | `/tasks/{task_id}/release` | releaseTask | Release my claim back to the group |
| POST | `/tasks/{task_id}/review` | reviewTask | Pass a review level (levels 2..N-1) (step-up) |
| GET | `/tasks/{task_id}/slots` | listTaskSlots | The task's document slots |
| POST | `/tasks/{task_id}/slots` | addTaskSlot | Add a slot to the task (one more candidate, or a conditional document that applies) |
| POST | `/tasks/{task_id}/slots/suggest` | suggestSlotTypes | Suggest the document slot of each file from its name (multi-file upload) |
| POST | `/tasks/{task_id}/slots/{slot_id}/files` | uploadSlotFile | Upload a file into a document slot (new version if the slot has files) |
| DELETE | `/tasks/{task_id}/slots/{slot_id}/files/{file_id}` | withdrawSlotFile | Withdraw a file from a slot before the task is submitted |
| POST | `/tasks/{task_id}/start` | startTask | Move a Pending task to Ongoing with a start date |
| POST | `/tasks/{task_id}/submit` | submitTask | Submit for review (level 1 done) (step-up) |

## templates

| Method | Path | Operation | Summary |
|---|---|---|---|
| GET | `/data-hub/summary` | getDataHubSummary | The Data hub landing page, in one call (0.15.311) |
| GET | `/finance-hub/budget` | getFinanceBudget | Planned versus actual cost per site and per contractor (0.15.673) |
| GET | `/finance-hub/outstanding` | getFinanceHubOutstanding | The outstanding-advances money tile of the Finance hub (0.15.1004, B4) |
| GET | `/finance-hub/summary` | getFinanceHubSummary | The Finance hub landing page, in one call (0.15.361) |
| GET | `/import-aliases` | listImportAliases | The values of other files that mean a region, a PMIS role, a site, a contractor or a person (Q8, Q10, DI-1) |
| PUT | `/import-aliases` | saveImportAlias | Create or change one alias (reason, audited) |
| GET | `/import-batches` | listImportBatches | Upload batches visible to the caller |
| POST | `/import-batches` | uploadImportBatch | Upload a filled template: validate and create a batch |
| GET | `/import-batches/limits` | getImportLimits | The size and row limits a template upload is checked against |
| GET | `/import-batches/{batch_id}` | getImportBatch | One batch (status and counts follow the rows and the records they created) |
| POST | `/import-batches/{batch_id}/decisions` | decideImportBatch | Approve, return or discard: row by row, or all at once (step-up) |
| GET | `/import-batches/{batch_id}/error-report` | downloadImportBatchErrorReport | The refused rows of a batch as an .xlsx to correct and upload again (0365, P4) |
| GET | `/import-batches/{batch_id}/rows` | listImportBatchRows | Preview: rows with action, diff and errors |
| GET | `/import-batches/{batch_id}/sites` | listImportBatchSites | Every site of the batch with its status, warnings and data gaps (0.15.4) |
| POST | `/import-batches/{batch_id}/submit` | submitImportBatch | Send the validated batch into the normal flow (L1 Data Entry) |
| POST | `/import-batches/{batch_id}/undo` | undoImportBatch | Undo an applied batch (admin override, reversible) (step-up) |
| GET | `/import-header-aliases` | listImportHeaderAliases | The column names a register import also accepts (DI-15) |
| PUT | `/import-header-aliases` | saveImportHeaderAlias | Create or change one written column name (reason, audited) |
| GET | `/import-intake` | getImportIntake | The review queue of the data intake (DI-3) |
| POST | `/import-intake/decide` | decideImportIntake | Accept or reject staged names (a reason is required) |
| POST | `/import-intake/stage` | stageImportIntake | Put written names in the review queue (links nothing) |
| PATCH | `/master-import/diffs/{diff_id}` | resolveMasterImportDiff | Record the resolution of one difference (who, when, why) |
| GET | `/master-import/runs` | listMasterImportRuns | Legacy Master imports and reconciliation runs (Q1, Q211) |
| POST | `/master-import/runs` | uploadLegacyMaster | Upload the real Site Master (no _tpl): identify, check, compare; nothing is applied |
| GET | `/master-import/runs/{run_id}` | getMasterImportRun | One run with its structure check and summary |
| POST | `/master-import/runs/{run_id}/apply` | applyMasterImportRun | Enter the typed task columns of a run through the normal batch flow (step-up) |
| GET | `/master-import/runs/{run_id}/diffs` | listMasterImportDiffs | The comparison report: differences and exceptions of a run (Q211) |
| GET | `/master-import/runs/{run_id}/export` | exportMasterImportDiffs | The comparison report as XLSX (site, field, both values, source, reason, resolution) |
| GET | `/master-import/runs/{run_id}/file` | downloadMasterImportFile | The original file of a run, as uploaded (audited) |
| GET | `/master-import/runs/{run_id}/sites` | listMasterImportRunSites | Every site of the file with its status, warnings and data gaps (0.15.4) |
| GET | `/template-mapping` | getTemplateMapping | The task fields the stream templates and the Master sheet carry (Q207) |
| POST | `/template-mapping` | saveTemplateMapping | Test (dry run) or save a change of the template mapping |
| GET | `/templates` | listTemplates | Approved templates the caller may download or use |
| GET | `/templates/{template_id}/changes` | getTemplateChanges | What changed between two versions of a template (columns added, removed, renamed) |
| GET | `/templates/{template_id}/download` | downloadTemplate | Download the current version (hidden `_tpl` sheet holds template_id and version) |

## time

| Method | Path | Operation | Summary |
|---|---|---|---|
| PUT | `/time/entries` | putTimeEntry | Set the minutes of one task and day (0.15.1452, ENG-12) |
| GET | `/time/team` | getTimeTeam | Submitted weeks of other people you may see (0.15.1452, ENG-12) |
| POST | `/time/timer/start` | startTimeTimer | Start the timer on a task (0.15.1452, ENG-12) |
| POST | `/time/timer/stop` | stopTimeTimer | Stop the running timer (0.15.1452, ENG-12) |
| GET | `/time/week` | getTimeWeek | My timesheet week (0.15.1452, ENG-12) |
| POST | `/time/week/decide` | decideTimeWeek | Approve or return a submitted week (0.15.1452, ENG-12) |
| POST | `/time/week/submit` | submitTimeWeek | Submit the week (0.15.1452, ENG-12) |

## users

| Method | Path | Operation | Summary |
|---|---|---|---|
| GET | `/email-change-requests` | listEmailChangeRequests | Email change requests to decide (0.9.2) |
| POST | `/email-change-requests/{request_id}/decide` | decideEmailChangeRequest | Approve or reject an email change (0.9.2) (step-up) |
| GET | `/guests` | listGuests | The guest accounts, newest first, with their state (System Admin only) (0.15.730) |
| POST | `/guests` | createGuest | Create a view-only guest account with an end date (System Admin, step-up, reason, rate limited) (0.15.730) (step-up) |
| POST | `/guests/{user_id}/end` | endGuest | End a guest account now (System Admin, step-up, reason) (0.15.730) (step-up) |
| POST | `/guests/{user_id}/expiry` | extendGuest | Change the end date of a guest (System Admin, step-up, reason) (0.15.730) (step-up) |
| GET | `/me/api-tokens` | listApiTokens | My API tokens, newest first; `?all=1` lists everyone's (System Admin) (0.15.731) |
| POST | `/me/api-tokens` | createApiToken | Make a read-only API token with an end date (step-up, reason, rate limited) (0.15.731) (step-up) |
| POST | `/me/api-tokens/{token_id}/revoke` | revokeApiToken | Stop an API token at once (its owner or a System Admin, reason) (0.15.731) |
| GET | `/phone-change-requests` | listPhoneChangeRequests | Phone change requests to decide (0.12.6) |
| POST | `/phone-change-requests/{request_id}/decide` | decidePhoneChangeRequest | Approve or reject a phone change (0.12.6) (step-up) |
| GET | `/users` | listUsers | Registered employees (everyone who signed in with M365) |
| POST | `/users` | createLocalUser | Create a user who signs in with a password (local account, ADR 0012) |
| GET | `/users/deleted` | listDeletedUsers | Soft-deleted users (B14), newest deletion first |
| GET | `/users/invitations` | listUserInvitations | Invitations to join (pending, accepted, revoked, expired), newest first |
| POST | `/users/invitations` | createUserInvitation | Invite a new person by email, with the role and properties chosen now (step-up) |
| POST | `/users/invitations/{invitation_id}/resend` | resendUserInvitation | Send an invitation again (a new link; the old one stops working) (step-up) |
| POST | `/users/invitations/{invitation_id}/revoke` | revokeUserInvitation | Revoke a pending invitation; its link stops working at once |
| GET | `/users/picker` | pickUsers | Name picker for any active user (id, display name, employee ID only) |
| POST | `/users/{id}/passkeys/revoke` | revokeUserPasskeys | Revoke every passkey of one account (System Admin, reason, step-up) (0.15.194) (step-up) |
| GET | `/users/{user_id}` | getUser | One user with assignments and groups |
| PATCH | `/users/{user_id}` | updateUser | Change status, display name or employee ID (admin) (step-up) |
| POST | `/users/{user_id}/delete` | deleteUser | Soft-delete a user (B14); reversible with restore (step-up) |
| GET | `/users/{user_id}/effective-access` | getUserEffectiveAccess | What one person can open today (read-only) |
| PUT | `/users/{user_id}/org` | setUserOrg | Set a user's direct manager and department (step-up) |
| POST | `/users/{user_id}/password-reset` | resetUserPassword | Set a temporary password for a user (local sign-in) (step-up) |
| POST | `/users/{user_id}/purge` | purgeUser | Delete a soft-deleted user permanently; the identifiers are freed (0.15.6) (step-up) |
| POST | `/users/{user_id}/restore` | restoreUser | Restore a soft-deleted user (B14) (step-up) |
| PUT | `/users/{user_id}/two-factor` | setUserTwoFactor | Turn two-factor (TOTP) on or off for a user (0.5.0) (step-up) |
| PUT | `/users/{user_id}/two-factor/enforced` | setUserTwoFactorEnforced | Mark or unmark two-factor as enforced by an admin (0.9.2) (step-up) |
| POST | `/users/{user_id}/two-factor/enrol-code` | issueUserTwoFactorEnrolCode | Issue a new one-time enrolment code for a user who is waiting for enrolment (0.6.0) (step-up) |
| POST | `/users/{user_id}/two-factor/reset` | resetUserTwoFactor | Reset a user's two-factor after a lost phone (0.5.0) (step-up) |

## warehouse

| Method | Path | Operation | Summary |
|---|---|---|---|
| GET | `/entity-locks` | listEntityLocks | Open locks of the Warehouse and the Daily Plan (0.15.408) |
| POST | `/entity-locks/columns/{kind}/{field}` | lockEntityColumn | Lock a column for every record of the kind (0.15.408) (step-up) |
| DELETE | `/entity-locks/columns/{kind}/{field}` | unlockEntityColumn | Unlock a column (0.15.408) (step-up) |
| POST | `/entity-locks/{kind}/{target_id}` | lockEntity | Lock one item, movement, plan or plan row (0.15.408) (step-up) |
| DELETE | `/entity-locks/{kind}/{target_id}` | unlockEntity | Unlock one item, movement, plan or plan row (0.15.408) (step-up) |
| GET | `/warehouse/config-gaps` | getWarehouseConfigGaps | The owner data still missing (Q107, D58, Q32) |
| GET | `/warehouse/demand` | warehouseDemand | The material demand of the plan |
| GET | `/warehouse/dispatch-status` | listSiteDispatch | TE dispatch of the sites (D6), the Q65 date and the need-based status |
| GET | `/warehouse/dispatch-status/{site_id}` | getSiteDispatch | TE dispatch of one site, line by line (shown on the site and in the Warehouse) |
| GET | `/warehouse/gate-log` | listGateLog | The material gate log |
| POST | `/warehouse/gate-log` | addGateLog | Log one gate pass |
| GET | `/warehouse/item-columns` | listWarehouseItemColumns | Extra columns of the item master (active ones for whoever reads the items; hidden ones too with `include_inactive` for the System Admin or the `fields` delegate) |
| POST | `/warehouse/item-columns` | createWarehouseItemColumn | Add an extra column to the item master |
| PATCH | `/warehouse/item-columns/{code}` | updateWarehouseItemColumn | Edit, order or hide an extra column (hiding keeps the values) |
| GET | `/warehouse/items` | listWarehouseItems | Item master |
| POST | `/warehouse/items` | createWarehouseItem | Add an item (System Admin, or the Inventory Supervisor by delegation `warehouse.items.edit`) |
| GET | `/warehouse/items/{item_id}` | getWarehouseItem | One item with need rules |
| PATCH | `/warehouse/items/{item_id}` | updateWarehouseItem | Edit or deactivate (never deleted) |
| DELETE | `/warehouse/items/{item_id}` | deleteWarehouseItem | Hide an item (never deleted since 0.15.408) |
| GET | `/warehouse/items/{item_id}/history` | getWarehouseItemHistory | History of one item (0.15.410) |
| GET | `/warehouse/items/{item_id}/suppliers` | listWarehouseItemSuppliers | Suppliers of an item, the preferred one first (contract 0.15.1541) |
| PUT | `/warehouse/items/{item_id}/suppliers/{party_id}` | putWarehouseItemSupplier | List, prefer or remove one supplier of an item (System Admin or a delegate of warehouse.items.edit for all regions) |
| GET | `/warehouse/lots/suggest` | suggestStockLots | First-expiry-first suggestion for a quantity (0.15.3822) |
| GET | `/warehouse/materials-flow` | getMaterialsFlow | Materials flow per item, with the differences (0.15.1414) |
| GET | `/warehouse/movements` | listStockMovements | Stock movements |
| POST | `/warehouse/movements` | createStockMovement | Create a warehouse document (DN, RN, PL, OPEN or ADJ) with its lines |
| GET | `/warehouse/movements/{movement_id}` | getStockMovement | One movement |
| POST | `/warehouse/movements/{movement_id}/cancel` | cancelStockMovement | Cancel a pending movement and release the reservation |
| GET | `/warehouse/pac-settings` | getWarehousePacSettings | Where the CW PAC form takes its quantities (RG-ASB, migration 2912) |
| PUT | `/warehouse/pac-settings` | putWarehousePacSettings | Set where the CW PAC form takes its quantities (System Admin or a delegate of warehouse.items.edit for all regions) |
| POST | `/warehouse/quarantine-exits` | createQuarantineExit | Take quarantined stock out of quarantine (repaired, written off or returned to the supplier) |
| GET | `/warehouse/region-vendors` | listRegionVendors | The WL vendor of each region (Setting tblRegionVendor, D58) |
| PUT | `/warehouse/region-vendors/{region_id}` | putRegionVendor | Set or clear the WL vendor of a region (System Admin or a delegate of warehouse.items.edit for all regions) |
| GET | `/warehouse/reorder-limits` | listReorderLimits | Items with a reorder limit and whether the available stock is at or under it (contract 0.15.342) |
| PUT | `/warehouse/reorder-limits/{item_id}` | putReorderLimit | Set or clear the reorder limit of an item (System Admin or a delegate of warehouse.items.edit for all regions) |
| GET | `/warehouse/rma` | listWarehouseRma | Supplier returns (RMA), newest first (contract 0.15.342) |
| POST | `/warehouse/rma` | createWarehouseRma | Record a supplier return (needs the warehouse create right). Tracking only, no stock effect |
| GET | `/warehouse/rma/prefill` | getWarehouseRmaPrefill | A draft supplier return from the latest returned-to-supplier exit of an item (0.15.1517) |
| GET | `/warehouse/rma/suppliers` | listWarehouseRmaSuppliers | Active supplier parties for the RMA picker (0.15.1517) |
| POST | `/warehouse/rma/{rma_id}/status` | setWarehouseRmaStatus | Move a supplier return on (sent, then replaced, credited or rejected, then closed) |
| GET | `/warehouse/stock` | listStockLevels | On hand, reserved and pending quantities |
| GET | `/warehouse/stock/lots` | listStockLots | Stock per lot, oldest expiry first (0.15.3822) |

## wiki

| Method | Path | Operation | Summary |
|---|---|---|---|
| GET | `/wiki` | listWikiPages | The wiki pages, by team (0.15.8066) |
| POST | `/wiki` | createWikiPage | Create a wiki page (0.15.8066) |
| GET | `/wiki/stale` | listStaleWikiPages | Wiki pages whose re-verification falls due within 14 days (0.15.4250) |
| GET | `/wiki/{id}` | getWikiPage | One wiki page (0.15.4250) |
| PUT | `/wiki/{id}` | saveWikiPage | Save a wiki page (0.15.8066) |
| POST | `/wiki/{id}/hide` | hideWikiPage | Hide a wiki page, never delete it (0.15.8066) |
| POST | `/wiki/{id}/verify` | verifyWikiPage | Stamp a wiki page verified (0.15.4250) |

## workflow

| Method | Path | Operation | Summary |
|---|---|---|---|
| GET | `/workflow/site-migrations` | listSiteMigrations | Site migration log |
| POST | `/workflow/site-migrations/{migration_id}/revert` | revertSiteMigration | Move a site back to its previous version (only if nothing was approved since) (step-up) |
| GET | `/workflow/version-archive` | listWorkflowVersionArchive | The archived (deleted) workflow versions (0.15.436) |
| POST | `/workflow/version-archive/{id}/restore` | restoreWorkflowVersion | Restore an archived workflow version as it was (0.15.436) (step-up) |
| GET | `/workflow/versions` | listWorkflowVersions | Workflow definition versions with site counts |
| POST | `/workflow/versions` | createWorkflowDraft | Create a draft (copy of a published version) for structural changes |
| GET | `/workflow/versions/{version}` | getWorkflowVersion | Full definition of a version (milestones, gates, task placements) |
| PUT | `/workflow/versions/{version}` | replaceWorkflowDraft | Replace the structure of a draft (add, remove, reorder milestones and gates; move tasks) (step-up) |
| POST | `/workflow/versions/{version}/delete` | deleteWorkflowVersion | Delete an old published version after archiving a full snapshot (0.15.436) (step-up) |
| POST | `/workflow/versions/{version}/discard` | discardWorkflowDraft | Discard a draft that no site uses (step-up) |
| PATCH | `/workflow/versions/{version}/gates/{code}` | updateGateLight | Light change to a gate (names, conditions, SLA, custom fields); applies to gates not yet open (step-up) |
| PUT | `/workflow/versions/{version}/lock-mode` | putWorkflowLockMode | The sequence lock mode of a draft version (strict or open) |
| POST | `/workflow/versions/{version}/migration-preview` | previewSiteMigration | Preview migrating sites to this version (tasks kept, added, retired; date changes; blockers) |
| POST | `/workflow/versions/{version}/migrations` | migrateSites | Migrate the previewed sites to this published version (one transaction) (step-up) |
| PATCH | `/workflow/versions/{version}/milestones/{code}` | updateMilestoneLight | Light change to a milestone (names, custom fields, counts in Project Status); applies at once (step-up) |
| PUT | `/workflow/versions/{version}/milestones/{code}/task-order` | reorderMilestoneTasks | Reorder the tasks of one milestone (step-up) |
| POST | `/workflow/versions/{version}/publish` | publishWorkflowVersion | Publish a draft (structural change); new sites use it (step-up) |
| POST | `/workflow/versions/{version}/remove` | removeWorkflowItem | Remove a task, milestone or gate (deleted if no site data refers to it, otherwise deactivated) (step-up) |
| GET | `/workflow/versions/{version}/sla-weight` | getWorkflowSlaWeight | SLA rule and weight of every task of a workflow version |
| POST | `/workflow/versions/{version}/tasks` | createTaskDefinition | Add a task inside a milestone of a draft (or of a published version, decision B8) (step-up) |
| POST | `/workflow/versions/{version}/tasks/insert` | insertTaskDefinition | Insert a task into a milestone among existing tasks, with cascade rewiring (decision B8; B9 does not block it) (step-up) |
| POST | `/workflow/versions/{version}/tasks/insert-preview` | previewTaskInsert | Preview the chain affected by inserting a task between existing tasks (nothing is written) |
| PATCH | `/workflow/versions/{version}/tasks/{task_code}` | updateTaskDefinition | Rename EN/AR, counts toward the milestone, deactivate or reactivate, move to another milestone (draft only) (step-up) |
| PUT | `/workflow/versions/{version}/tasks/{task_code}/closing` | setTaskClosing | Choose (or clear) the task that closes its milestone (step-up) |
| PUT | `/workflow/versions/{version}/tasks/{task_code}/estimate` | putTaskEstimate | Estimated man-days and planned duration of a task (draft) |
| PUT | `/workflow/versions/{version}/tasks/{task_code}/predecessors` | replaceTaskPredecessors | Replace the predecessors of a task (step-up) |
| PUT | `/workflow/versions/{version}/tasks/{task_code}/sla-rule` | putTaskSlaRule | Save the base SLA rule of a task (versioned) |
| POST | `/workflow/versions/{version}/tasks/{task_code}/sla-rules/{rule_id}/remove` | removeTaskSlaRule | Delete an SLA rule no task uses, or deactivate it |
| PUT | `/workflow/versions/{version}/tasks/{task_code}/successors` | replaceTaskSuccessors | Replace the successors of a task (the tasks that wait for it) (step-up) |
| PUT | `/workflow/versions/{version}/tasks/{task_code}/weight` | putTaskWeight | Counts in project weight, weight value and weight group of a task (draft) |
| GET | `/workflow/versions/{version}/weight-totals` | getWorkflowWeightTotals | Weight group totals of a workflow version (live check) |
