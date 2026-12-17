# API reference

Generated from `contracts/openapi.yaml` by `tools/docs/gen-docs.py`. Do not edit by hand; run the script.

2363 operations. Base path as in the contract `servers` entry. Full request and response shapes are in the contract.


## AI

| Method | Path | Operation | Summary |
|---|---|---|---|
| GET | `/ai/answers` | listAiAnswers | The caller's saved AI answers, newest first (0.15.9589) |
| POST | `/ai/answers` | postAiAnswer | Save an AI answer as a report (0.15.9589) |
| GET | `/ai/answers/{id}` | getAiAnswer | One saved AI answer of the caller (0.15.9589) |
| DELETE | `/ai/answers/{id}` | deleteAiAnswer | Delete one saved AI answer of the caller (0.15.9589) |
| GET | `/ai/answers/{id}/export` | exportAiAnswer | Export one saved AI answer as a file (0.15.9589) |
| POST | `/ai/ask` | postAiAsk | Ask a free-form question over records of the AI record reader (0.15.9588, citations spec) |
| GET | `/ai/ask/availability` | getAiAskAvailability | Whether the independent Ask module is present in this installation (0.15.9940) |
| POST | `/ai/ask/connect-thread` | postAiAskConnectThread | Answer a queued Connect Ask thread through the one AI engine (0.15.9937) |
| POST | `/ai/ask/convert` | convertAiAsk | Convert an ask answer to a proposed task, report or decision (0.15.9734) |
| GET | `/ai/ask/sessions` | listAskSessions | List my ask sessions (0.15.9734, ask memory) |
| POST | `/ai/ask/sessions` | createAskSession | Open an ask session (0.15.9734, ask memory) |
| GET | `/ai/ask/sessions/{session_id}` | getAskSession | Read one of my ask sessions with its turns (0.15.9734, ask memory) |
| PATCH | `/ai/ask/sessions/{session_id}` | renameAskSession | Rename one of my ask sessions (0.15.9734, ask memory) |
| DELETE | `/ai/ask/sessions/{session_id}` | deleteAskSession | Delete one of my ask sessions (0.15.9734, ask memory) |
| POST | `/ai/data-quality` | postAiDataQuality | Data-quality suggestions for the visible sites (0.15.9892+, citations spec) |
| GET | `/ai/design48/mobile/records` | listDesign48MobileRecords | The caller's persisted Connect Mobile records for one surface item (migration 12231) |
| POST | `/ai/design48/mobile/records` | createDesign48MobileRecord | Save one persisted Connect Mobile record (migration 12231) |
| POST | `/ai/design48/mobile/records/{id}/transition` | transitionDesign48MobileRecord | Move one persisted Connect Mobile record to a new status (migration 12231) |
| POST | `/ai/design48/mobile/run` | runDesign48Mobile | Run one Connect Mobile operation under the caller's effective settings (migration 12231) |
| GET | `/ai/design48/mobile/settings` | getDesign48MobileSettings | The caller's effective Connect Mobile settings (migration 12231) |
| PUT | `/ai/design48/mobile/settings` | saveDesign48MobileSettings | Save one stored Connect Mobile settings layer (migration 12231) |
| GET | `/ai/design48/mobile/settings/export` | exportDesign48MobileSettings | Export the effective Connect Mobile settings and their layers (migration 12231) |
| POST | `/ai/design48/mobile/settings/rollback` | rollbackDesign48MobileSettings | Roll one Connect Mobile settings layer back to a stored version (migration 12231) |
| GET | `/ai/design48/mobile/surface` | getDesign48MobileSurface | The persisted Connect Mobile surface, its items, grants and effective settings (migration 12231) |
| POST | `/ai/design48/mobile/tick` | tickDesign48Mobile | Run the Connect Mobile trigger tick now (migration 12231) |
| POST | `/ai/doc-reading` | postAiDocReading | Read one photo of a document with the vision model (0.15.9892+, citations spec) |
| POST | `/ai/draft-text` | postAiDraftText | Draft text for one site (0.15.9892+, citations spec) |
| POST | `/ai/feedback` | postAiFeedback | Rate one of the caller's own AI calls (governance.feedback) |
| POST | `/ai/records/aggregate` | aiRecordsAggregate | Count records of one kind for the AI features (0.15.9587, citations spec) |
| POST | `/ai/records/list` | aiRecordsList | List records of one kind for the AI features (0.15.9587, citations spec) |
| POST | `/ai/records/open` | aiRecordsOpen | Open several records at once for the AI features (0.15.9587, citations spec) |
| GET | `/ai/records/{kind}/{id}` | getAiRecord | Read one record for the AI as the caller (0.15.9586, citations spec) |
| POST | `/ai/search` | postAiSearch | Natural-language site search (0.15.9892+, citations spec) |
| POST | `/ai/summarize` | postAiSummarize | Summarize the task status of one site (0.15.9892+, citations spec) |
| POST | `/ai/training/grade` | postAiTrainingGrade | Grade one simulation training quiz for the caller (AI-11.01) |
| GET | `/ai/training/modules` | getAiTrainingModules | Approved simulation training modules for the caller (AI-11.01) |
| GET | `/ai/visual-inspection` | listAiVisualInspections | List visual-inspection drafts in my regions (0.15.12234) |
| POST | `/ai/visual-inspection` | postAiVisualInspection | Draft an AI visual inspection for human review (0.15.12234, ISDP-09) |
| GET | `/ai/visual-inspection/stats` | getAiVisualStats | Live visual-inspection dashboard counts (0.15.12234) |
| GET | `/ai/visual-inspection/{id}` | getAiVisualInspection | Read one visual-inspection draft in my regions (0.15.12234) |
| POST | `/ai/visual-inspection/{id}/decision` | decideAiVisualInspection | Approve or reject the visual-inspection draft only (0.15.12234) |
| POST | `/ai/visual-inspection/{id}/run` | runAiVisualInspection | Run or re-run a requested visual inspection (0.15.12234) |
| GET | `/ai/write` | aiWriteState | What AI writing allows this user right now (0.15.2020) |
| POST | `/ai/write/ops-plan` | aiWriteOpsPlan | Draft an operations/automation plan from natural language (simulation only, never executed) |
| POST | `/ai/write/plc-external/assess` | aiWritePlcExternalAssess | Assess a PLC external read against the stored settings (compute-only, nothing fetched or sent) |
| GET | `/ai/write/plc-external/settings` | aiWritePlcExternalSettings | Stored PLC external read-only settings (PLC-117..125, admin only, off by default) |
| POST | `/ai/write/preview` | aiWritePreview | Governed-write preview, diff and QC, nothing stored or executed (0.15.9943) |
| POST | `/ai/write/propose` | aiWritePropose | Ask the model for one write proposal (0.15.2020) |
| POST | `/ai/write/qc` | aiWriteQc | Unified AI QC over supplied records (0.15.9943) |
| GET | `/ai/write/requests` | aiWriteRequests | The caller's AI write requests, newest first (all of them for an admin with all=1) (0.15.2020) |
| POST | `/ai/write/requests/{id}/approve` | aiWriteApprove | Approve a proposal; it runs once as the person who asked (0.15.2020) |
| POST | `/ai/write/requests/{id}/reject` | aiWriteReject | Reject a proposal (0.15.2020) |
| POST | `/ai/write/requests/{id}/rollback-preview` | aiWriteRollbackPreview | Rollback preview for the asker's request, nothing executed (0.15.9943) |
| POST | `/ai/write/requests/{id}/second` | aiWriteSecond | Second approval of a proposal by another holder of ai.write (0.15.2020) |
| GET | `/settings/ai/platform` | getAiPlatform | AI platform settings and status (0.15.9587, off by default) |
| PUT | `/settings/ai/platform` | setAiPlatform | Save AI platform settings (0.15.9587, audited) |
| POST | `/settings/ai/platform/simulate` | simulateAiPlatform | Simulate the AI platform gate, plan, drift and incident response (0.15.9587) |
| POST | `/settings/ai/write/confirm` | settingsAiWriteConfirm | Confirm a staged relaxing AI write governance change (second admin) (0.15.9650) |
| POST | `/settings/ai/write/review` | settingsAiWriteReview | Record a monthly AI write governance review (0.15.9650) |

## Fleet

| Method | Path | Operation | Summary |
|---|---|---|---|
| POST | `/field-trips/escalate` | escalateFieldTrip | Escalate a waiting field trip request one level up (0.15.803) |
| GET | `/field-trips/status` | getFieldTripStatus | The plan-row request dots of one site (0.15.803) |

## Settings

| Method | Path | Operation | Summary |
|---|---|---|---|
| GET | `/settings/ai` | getAiSettings | The AI configuration (0.15.9892) |
| PUT | `/settings/ai` | putAiSettings | Set the AI configuration (reason, step-up, If-Match, audited) (0.15.9892) |
| GET | `/settings/ai/analytics` | getAiAnalytics | AI usage analytics over the ai_calls audit (admin, governance.analytics) |
| POST | `/settings/ai/automation/simulate` | simulateAiAutomation | Preview the AI automation / operations-manager decision for one action kind (admin) |
| GET | `/settings/ai/calls` | getAiCalls | The per-use audit of AI calls of one day (admin) (0.15.9892) |
| POST | `/settings/ai/eval` | runAiEval | Run AI evaluation golden cases through the configured model (admin, governance.evaluation) |
| GET | `/settings/ai/eval/reviews` | getAiEvalReviews | Borderline AI evaluation human-review queue (admin) |
| POST | `/settings/ai/eval/reviews/{id}/decision` | decideAiEvalReview | Decide one borderline AI evaluation case (admin, step-up, audited) |
| GET | `/settings/ai/feedback/candidates` | getAiFeedbackCandidates | Correction feedback as draft golden cases (admin, governance.feedback) |
| PUT | `/settings/ai/key` | putAiProviderKey | Set or replace one provider key (write-only, encrypted at rest) (0.15.9892) |
| GET | `/settings/ai/knowledge` | getAiKnowledgeStatus | AI knowledge-source governance status (admin, governance.knowledge) |
| POST | `/settings/ai/prompt-diff` | diffAiPromptVersions | Diff two system-prompt versions for approve/rollback review (admin) |
| POST | `/settings/ai/routing/simulate` | simulateAiRouting | Simulate the AI policy-routing decision without calling a model (admin) |
| PUT | `/settings/ai/semantic` | putAiSemantic | Save the semantic index settings (0.15.9735) |
| POST | `/settings/ai/test` | testAiConnection | Test one saved AI provider connection (local server or paid provider) |
| PUT | `/settings/ai/visual` | putAiVisual | Save the AI visual inspection settings (0.15.12234, ISDP-09) |
| PUT | `/settings/ai/write` | settingsAiWritePut | Save the AI write block (admin) (0.15.2020) |
| PUT | `/settings/ai/write/key` | settingsAiWriteKeyPut | Set or replace the write token of one scope (write-only, encrypted at rest) (0.15.2020) |
| GET | `/settings/masked-fields` | getMaskedFields | The masking list (0.15.9914) |
| PUT | `/settings/masked-fields` | putMaskedFields | Replace the masking list (0.15.9914, audited, ETag + step-up) |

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
| GET | `/approval-engine` | getApprovalEngine | Approval engine state (switch, escalate_workdays, areas, stages, separation of duties, version; settings view) |
| PUT | `/approval-engine` | putApprovalEngine | Set approval engine switch and stages (all-regions settings admin, reason, step-up, If-Match) |
| GET | `/approval-engine/decisions` | getApprovalDecisions | One decision record, newest first (approvals view, region-filtered) |
| POST | `/approval-engine/escalation-tick` | postApprovalEscalationTick | Run the approval escalation tick now (settings admin, step-up) |
| GET | `/approval-engine/inbox` | getApprovalInbox | One approvals inbox (workflow tasks and quorum subjects waiting on the caller) |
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

## ask

| Method | Path | Operation | Summary |
|---|---|---|---|
| POST | `/ask` | askAsk | Ask a question (deterministic engine; the local-model tier takes what it cannot resolve) |
| POST | `/ask/extensions` | askExtension | One Ask extension action (multi-step, compare, report, convert, glossary, save/share, research, writing, feedback) |
| GET | `/ask/features` | getAskModuleFeatures | The public Ask feature flags |
| POST | `/ask/initiation-proposal` | initiationProposal | Project-initiation assistant proposal decision (12114) |
| POST | `/ask/pmi-report-context` | pmiReportAskContext | PMI/PRINCE2 report Ask context (topic 9) |
| GET | `/ask/shared/{token}` | getAskShared | A shared saved Ask chat by token |
| POST | `/ask/supporting-draft` | supportingDraft | Fully Supporting Ask draft preview for any suitable surface (INIT-07) |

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

## attendance

| Method | Path | Operation | Summary |
|---|---|---|---|
| GET | `/admin/attendance/approvals` | listAttendanceApprovals | The off-site approval queue |
| GET | `/admin/attendance/config` | getAttendanceConfig | The attendance setting |
| PUT | `/admin/attendance/config` | setAttendanceConfig | Change the attendance setting (audited, reason required) |
| GET | `/admin/attendance/daily` | getAttendanceDaily | Daily attendance report |
| GET | `/admin/attendance/distance-report` | getAttendanceDistanceReport | Aggregated distance report by site, day, task, Permit to Work and contractors team |
| GET | `/admin/attendance/distance-report.csv` | getAttendanceDistanceReportCsv | The aggregated distance report rows as CSV |
| POST | `/admin/attendance/entries/decide-many` | decideAttendanceMany | Decide many off-site punches with one reason |
| POST | `/admin/attendance/entries/{id}/adjust` | adjustAttendanceEntry | Adjust the times of a closed punch (audited, reason required) |
| POST | `/admin/attendance/entries/{id}/decide` | decideAttendanceEntry | Approve or reject an off-site punch |
| GET | `/admin/attendance/exceptions` | getAttendanceExceptions | Punches that need a manager's look |
| POST | `/admin/attendance/field-ask-draft` | attendanceFieldAskDraft | AI/Ask draft summary of the distance report (human review, writes nothing) |
| GET | `/admin/attendance/field-dashboard` | getAttendanceFieldDashboard | Today field clock-in live readings |
| GET | `/admin/attendance/field-link/config` | getAttendanceFieldLinkConfig | The field clock-in link setting |
| PUT | `/admin/attendance/field-link/config` | setAttendanceFieldLinkConfig | Change the field clock-in link setting (audited, reason required) |
| GET | `/admin/attendance/holidays` | getAttendanceHolidays | The holidays the attendance reports use |
| GET | `/admin/attendance/payroll` | getAttendancePayroll | Monthly payroll figures per person |
| GET | `/admin/attendance/payroll.csv` | getAttendancePayrollCsv | Monthly payroll as a CSV file |
| GET | `/me/attendance` | getMyAttendance | My open punch and the last 14 |
| POST | `/me/attendance/clock-in` | attendanceClockIn | Clock in at a site, or from another place when that setting is on |
| POST | `/me/attendance/clock-in-field` | attendanceClockInField | Atomic GPS clock-in plus explicit task / Permit to Work / contractors team link |
| POST | `/me/attendance/clock-out` | attendanceClockOut | Clock out |
| POST | `/me/attendance/entries/{id}/field-link` | linkAttendanceField | Link my own punch to the explicitly chosen task, Permit to Work and contractors team |
| GET | `/me/attendance/field-options` | getAttendanceFieldOptions | Explicit field clock-in choices for a site (my tasks, active Permits to Work, contractor teams) |
| GET | `/me/attendance/sites` | listMyAttendanceSites | Sites where I have an open task now |

## audit

| Method | Path | Operation | Summary |
|---|---|---|---|
| GET | `/audit-log` | listAuditLog | Read the Audit Log (append-only; no write endpoint exists) |
| GET | `/audit-log/archive` | listAuditArchive | The archived prefix of the Audit Log (migration 1844) |
| POST | `/audit-log/archive/exports` | exportAuditArchive | Export the archived prefix of the Audit Log as CSV (migration 1845) |
| GET | `/audit-log/archive/exports/{id}/download` | downloadAuditArchiveExport | Download an archive export (the requester's own, before it expires) |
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

## contract-lifecycle

| Method | Path | Operation | Summary |
|---|---|---|---|
| GET | `/construction` | getConstructionPack | The construction pack records (0.15.9927) |
| GET | `/construction/deadlines` | getConstructionDeadlines | Construction deadlines and LTIFR (0.15.9927) |
| GET | `/construction/settings` | getConstructionPackSettings | The construction pack settings (0.15.9927) |
| PUT | `/construction/settings` | setConstructionPackSettings | Save the construction pack settings (reason, audited) (0.15.9927) |
| POST | `/construction/{kind}` | saveConstructionRecord | Save one construction record by code (0.15.9927) |
| GET | `/contract-lifecycle` | listContracts | List contracts (0.15.9636) |
| POST | `/contract-lifecycle` | createContract | Create a contract in draft (0.15.9636) |
| GET | `/contract-lifecycle/expiry` | getContractLifecycleExpiry | Contract expiry and renewal alerts (0.15.9636) |
| GET | `/contract-lifecycle/summary` | getContractLifecycleSummary | Contract lifecycle summary by state (0.15.9636) |
| GET | `/contract-lifecycle/{id}` | getContract | One contract with amendments and history (0.15.9636) |
| PUT | `/contract-lifecycle/{id}` | updateContract | Update a contract (If-Match) (0.15.9636) |
| POST | `/contract-lifecycle/{id}/amendments` | addContractAmendment | Add a contract amendment (0.15.9636) |
| PUT | `/contract-lifecycle/{id}/amendments/{amendmentId}` | updateContractAmendment | Update a draft amendment (0.15.9636) |
| POST | `/contract-lifecycle/{id}/amendments/{amendmentId}/apply` | applyContractAmendment | Apply an approved amendment (0.15.9636) |
| POST | `/contract-lifecycle/{id}/amendments/{amendmentId}/approve` | approveContractAmendment | Approve an amendment (0.15.9636) |
| POST | `/contract-lifecycle/{id}/amendments/{amendmentId}/reject` | rejectContractAmendment | Reject an amendment (0.15.9636) |
| POST | `/contract-lifecycle/{id}/renewal/complete` | completeContractRenewal | Complete a contract renewal (0.15.9636) |
| POST | `/contract-lifecycle/{id}/renewal/start` | startContractRenewal | Start a contract renewal (0.15.9636) |
| POST | `/contract-lifecycle/{id}/transition` | transitionContract | Move a contract through its lifecycle (0.15.9636) |
| GET | `/site-esg-asset` | getSiteEsgAsset | The site ESG / asset lifecycle records (0.15.10948) |
| GET | `/site-esg-asset/assets` | getAssetLifecycle | The asset warranty / maintenance picture (0.15.10948) |
| GET | `/site-esg-asset/esg` | getSiteEsg | The site ESG picture (0.15.10948) |
| GET | `/site-esg-asset/settings` | getSiteEsgAssetSettings | The site ESG / asset lifecycle settings (0.15.10948) |
| PUT | `/site-esg-asset/settings` | setSiteEsgAssetSettings | Save the site ESG / asset lifecycle settings (reason, audited) (0.15.10948) |
| POST | `/site-esg-asset/{kind}` | saveSiteEsgAssetRecord | Save one site ESG / asset record by code (0.15.10948) |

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
| GET | `/dashboard/ehs-ptw` | getDashboardEhsPtw | EHS / Permit to Work live card, active permits, stop-work, expiring certificates and PPE inspection due (0.15.4136) |
| GET | `/dashboard/ehs-ptw/ai-draft/{record_id}` | getEhsPtwAiDraft | AI/Ask draft summary of one Permit to Work, read only, never an approval (0.15.4136) |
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
| GET | `/pmo-integration/connectors` | listPmoConnectors | The external connector registry |
| PATCH | `/pmo-integration/connectors/{key}` | updatePmoConnector | Change one connector state (audited) |
| GET | `/pmo-integration/error-states` | getPmoErrorStates | The unified error states for the PMO dashboard |
| GET | `/pmo-integration/wiring` | getPmoWiring | The wiring status of every PMO module and link |
| GET | `/pmo-integration/wiring/checks` | listPmoWiringChecks | The wiring verification journal, newest first |
| POST | `/pmo-integration/wiring/verify` | verifyPmoWiring | Run the wiring verification and journal it (audited) |
| GET | `/pmo-wbs/{site_id}/cpm` | pmoWbsCpm | The critical path of one site's WBS |
| POST | `/pmo-wbs/{site_id}/level` | pmoWbsLevel | The resource-levelled schedule preview with suggested moves (suggests only) |
| POST | `/pmo-wbs/{site_id}/plc/sequence-preview` | pmoWbsPlcSequencePreview | Preview a PLC Sequence with critical path and float (PLC-034/035/036, computes only) |
| POST | `/pmo-wbs/{site_id}/plc/task-context-preview` | pmoWbsPlcTaskContextPreview | Preview the PLC context a task inherits from its origin (PLC-031, computes only) |
| POST | `/pmo-wbs/{site_id}/simulate` | pmoWbsSimulate | Simulate the WBS schedule with adjustments (computes, never stores the plan) |
| GET | `/pmo-wbs/{site_id}/wbs` | pmoWbsTree | The WBS tree of one site, with its dependencies |
| POST | `/pmo-wbs/{site_id}/wbs/dependencies` | pmoWbsDependencySave | Add or update a WBS dependency (audited) |
| DELETE | `/pmo-wbs/{site_id}/wbs/dependencies/{dependency_id}` | pmoWbsDependencyHide | Hide a WBS dependency (audited) |
| POST | `/pmo-wbs/{site_id}/wbs/nodes` | pmoWbsNodeCreate | Add a WBS node (audited) |
| PUT | `/pmo-wbs/{site_id}/wbs/nodes/{node_id}` | pmoWbsNodeUpdate | Update a WBS node (version required, audited) |
| DELETE | `/pmo-wbs/{site_id}/wbs/nodes/{node_id}` | pmoWbsNodeHide | Hide a WBS node (audited) |
| GET | `/portfolio/rollup` | getPortfolioRollup | Progress of every activated project, region and standout site (N-133, 0.15.2003; activation + reconciliation contract 0.15.12085) |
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
| GET | `/files` | listRecordFiles | The live files of one record from every file source (0.15.923) |
| POST | `/files/{file_id}/move` | moveDocumentFile | Move a misplaced file (all its versions) to another slot of the same site (0097) |
| GET | `/legal-holds` | listLegalHolds | Legal holds on files and sites |
| POST | `/legal-holds` | placeLegalHold | Place a legal hold on a file or on a site (step-up) |
| POST | `/legal-holds/{hold_id}/release` | releaseLegalHold | Release a legal hold (step-up) |
| GET | `/photo-slots/daily-plan` | listDailyPlanPhotos | The photos of the Daily Plan (0.15.535) |
| POST | `/photo-slots/daily-plan/files` | uploadDailyPlanPhoto | Add a photo to a site of the Daily Plan (0.15.535) |
| DELETE | `/photo-slots/daily-plan/{slot_id}/files/{file_id}` | withdrawDailyPlanPhoto | Withdraw a photo of the Daily Plan (0.15.535) |
| GET | `/photo-slots/status-update` | listStatusUpdatePhotos | The photos of the Status Update (0.15.535) |
| POST | `/photo-slots/status-update/files` | uploadStatusUpdatePhoto | Add a photo to a site of the Status Update (0.15.535) |
| DELETE | `/photo-slots/status-update/{slot_id}/files/{file_id}` | withdrawStatusUpdatePhoto | Withdraw a photo of the Status Update (0.15.535) |
| POST | `/sites/{site_id}/document-overrides` | createSiteDocumentOverride | Mark a document not required for one site (0097) |

## engines

| Method | Path | Operation | Summary |
|---|---|---|---|
| GET | `/engines/attachments` | listAttachments | Attachments of one owner, region filtered |
| POST | `/engines/attachments` | registerAttachment | Register an attachment record over stored bytes, validated by its profile |
| GET | `/engines/attachments/profiles` | listAttachmentProfiles | Attachment profiles over the existing storage door |
| POST | `/engines/attachments/profiles` | saveAttachmentProfile | Save an attachment profile (System Admin, reason, audited) |
| POST | `/engines/attachments/{id}/download-audit` | auditAttachmentDownload | Record a download before bytes are served |
| POST | `/engines/attachments/{id}/status` | setAttachmentStatus | Move an attachment along its status machine (System Admin, reason, audited) |
| GET | `/engines/catalogue` | getEngineCatalogue | Unified engine catalogue (relations, graph, documents, e-sign) |
| GET | `/engines/contracts/schemas` | listContractSchemas | Contract schema registry with generated artefacts |
| POST | `/engines/contracts/schemas` | saveContractSchema | Declare a schema once; OpenAPI fragment, CHECK and enums are generated (System Admin, reason, audited) |
| POST | `/engines/contracts/validate` | validateContract | Validate a payload against a declared schema |
| POST | `/engines/graph/validate` | validateDependencyGraph | Validate and analyse a dependency graph |
| POST | `/engines/import/paste-preview` | previewPastedImport | Preview pasted TSV/CSV as staged import rows through the one import runner (10900). Stores nothing. |
| GET | `/engines/import/profiles` | listImportProfiles | The import profile registry (10900) — key, source kind, EN/AR label, module, staged, undo and status (migrated, carrier, remaining). |
| GET | `/engines/labels` | listEngineLabels | Label catalogue with missing-Arabic count |
| POST | `/engines/labels` | upsertLabel | Upsert one label (System Admin, reason, audited) |
| GET | `/engines/labels/resolve` | resolveLabel | Resolve one label with the one fallback rule |
| POST | `/engines/labels/resolve-batch` | resolveLabelsBatch | Resolve many labels at once |
| POST | `/engines/scoring/evaluate` | evaluateScore | Evaluate one subject: mapping, weighting, banding, history |
| GET | `/engines/scoring/history` | listScoreHistory | Score history of a subject |
| GET | `/engines/scoring/profiles` | listScoreProfiles | Score profiles, factors and bands |
| POST | `/engines/scoring/profiles` | saveScoreProfile | Save a score profile with factors and bands (System Admin, reason, audited) |
| GET | `/engines/search` | engineSearch | One search query over registered corpora, permission and region filtered |
| GET | `/engines/search/corpora` | listSearchCorpora | Search corpus registry with entry counts |
| POST | `/engines/search/corpora` | registerSearchCorpus | Register or update a search corpus (System Admin, reason, audited) |
| POST | `/engines/search/index` | indexSearchEntry | Upsert one index entry through the search door |
| POST | `/engines/search/index/remove` | removeSearchEntry | Remove one index entry |
| GET | `/engines/settings` | getEnginesSettings | The unified engines settings (10900) with version and can_edit. |
| PUT | `/engines/settings` | putEnginesSettings | Change the unified engines settings (10900). System Admin, reason, step-up and If-Match; audited. |
| GET | `/engines/status` | getEngineStatus | Counters and settings of the five engines |
| GET | `/engines/templates/kinds` | listTemplateKinds | The template/form kind registry (10900) — library, field forms, intake, record templates, custom fields, registers and mail, with allowed placeholders. |
| POST | `/engines/templates/render` | renderTemplatePreview | Render a template body with the caller's data through the one renderer and sanitizer (10900). Stores nothing. |

## exports

| Method | Path | Operation | Summary |
|---|---|---|---|
| GET | `/exports` | listExports | The caller's own export jobs across every async kind (10900), newest first, cursor paging, optional kind filter. |
| POST | `/exports` | startExport | Start an export of a registered kind through the one export door (10900). Async kinds answer 202 with the job, sync kinds 200 with the file. The disable_export lock applies. |
| GET | `/exports/calendar/settings` | getCalendarSettings | Calendar and subscription settings (0.15.11712) |
| PUT | `/exports/calendar/settings` | saveCalendarSettings | Save calendar and subscription settings (0.15.11712) |
| GET | `/exports/kinds` | listExportKinds | The export kind registry (10900) — key, mode, EN/AR label, formats, module, job kind, notify, download rule, retention and status. |
| GET | `/exports/master` | listMasterExports | The caller's recent Master exports (within the retention window) |
| POST | `/exports/master` | startMasterExport | Start a full, partial or current-view export in the Site Master layout (job; needs the `export` grant) |
| GET | `/exports/master/{export_id}/download` | downloadMasterExport | Download a finished export (audited before streaming) |
| GET | `/exports/parts` | listExportParts | The parts the caller may export (the choices of the export dialog) |
| GET | `/exports/schedules` | listExportSchedules | The caller's scheduled Master exports (0.15.151) |
| PUT | `/exports/schedules` | saveExportSchedule | Create or change a scheduled Master export (0.15.151) |
| GET | `/exports/schedules/calendar` | getScheduleCalendar | Scheduling calendar (0.15.11712) |
| POST | `/exports/schedules/test-send` | testSendExportSchedule | Test-send a schedule draft before saving it (0.15.9907) |
| DELETE | `/exports/schedules/{id}` | deleteExportSchedule | Delete a scheduled Master export (0.15.151) |
| POST | `/exports/schedules/{id}/transfer` | transferExportSchedule | Transfer a schedule to a new owner (0.15.9907) |
| GET | `/exports/subscriptions` | listDeliverySubscriptions | Delivery subscriptions of the caller (0.15.11712) |
| PUT | `/exports/subscriptions` | saveDeliverySubscription | Save a delivery subscription (0.15.11712) |
| DELETE | `/exports/subscriptions/{id}` | removeDeliverySubscription | Remove a delivery subscription (0.15.11712) |
| GET | `/exports/unattended` | getExportUnattended | Whether scheduled exports may run unattended (export.unattended) |
| PUT | `/exports/unattended` | setExportUnattended | Switch unattended scheduled exports on or off (reason, If-Match, audited) |
| GET | `/exports/{id}/download` | downloadExport | Download a finished export job of any async kind through the one route (10900). The kind handler enforces its owner rule and audit; the disable_export lock applies. |
| GET | `/pmo/exports` | listPmoExports | The caller's own PMO exports, newest first (0.15.9630) |
| POST | `/pmo/exports/bulk` | startPmoBulkExport | Start a bulk export, one package per site in a zip, as a job (0.15.9630) |
| POST | `/pmo/exports/site-package` | startPmoSitePackage | Start one site package (pdf, xlsx, docx or png) as a job (0.15.9630) |
| GET | `/pmo/exports/{id}/download` | downloadPmoExport | Download the requester's own finished PMO export file (0.15.9630) |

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

## gis

| Method | Path | Operation | Summary |
|---|---|---|---|
| POST | `/gis/ai-drafts` | createGisAiDraft | Create an AI draft review |
| POST | `/gis/ai-drafts/{id}/decide` | decideGisAiDraft | Approve or reject an AI draft |
| GET | `/gis/field-collections` | listGisFieldCollections | List field collections |
| POST | `/gis/field-collections` | createGisFieldCollection | Capture one field point |
| POST | `/gis/field-collections/{id}/review` | reviewGisFieldCollection | Review a field collection |
| PUT | `/gis/layers` | saveGisLayers | Save GIS layer definitions |
| POST | `/gis/networks` | createGisNetwork | Create a GIS network |
| PUT | `/gis/networks/{id}` | saveGisNetwork | Edit a GIS network |
| POST | `/gis/networks/{id}/sites` | assignGisSites | Assign sites to a network |
| DELETE | `/gis/networks/{id}/sites/{siteId}` | unassignGisSite | Remove a site from a network |
| GET | `/gis/overview` | getGisOverview | The GIS hierarchy, layers and live summary |
| GET | `/gis/report` | getGisReport | GIS report rows (JSON or CSV) |
| GET | `/gis/route` | getGisRoute | Navigation order for one network |
| GET | `/maps/google/geocode` | googleGeocode | Address lookup through the server |
| GET | `/maps/google/status` | getGoogleMapsStatus | Google Maps availability |
| GET | `/maps/google/tiles/{layer}/{z}/{x}/{y}` | googleTile | One Google tile through the server |
| GET | `/settings/map-google-key` | getMapGoogleKey | Is a Google Maps key stored |
| PUT | `/settings/map-google-key` | saveMapGoogleKey | Save or clear the Google Maps key |

## groups

| Method | Path | Operation | Summary |
|---|---|---|---|
| GET | `/groups` | listGroups | Groups with member counts and matrix usage |
| POST | `/groups` | createGroup | Create a group (step-up) |
| GET | `/groups/{group_id}` | getGroup | One group with members |
| PATCH | `/groups/{group_id}` | updateGroup | Rename, describe or deactivate a group (step-up) |
| POST | `/groups/{group_id}/members` | addGroupMembers | Add members (step-up) |
| PATCH | `/groups/{group_id}/members/{user_id}` | setGroupMemberEnd | Set or clear the end date of a membership (step-up) |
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

## integration

| Method | Path | Operation | Summary |
|---|---|---|---|
| GET | `/integration/attachments` | integrationAttachments | The attachment crossing log (0.15.9578) |
| GET | `/integration/conflicts` | listIntegrationConflicts | The conflicts of a link (0.15.9570) |
| POST | `/integration/conflicts/{id}/resolve` | resolveIntegrationConflict | Resolve a conflict; erp_wins and newest_wins apply through the record's own doors |
| GET | `/integration/dead-letter` | integrationDeadLetter | The dead deliveries (0.15.9574) |
| POST | `/integration/deliveries/{id}/discard` | integrationDiscard | Discard a dead delivery (0.15.9922) |
| POST | `/integration/deliveries/{id}/requeue` | integrationRequeue | Requeue a dead delivery |
| GET | `/integration/feeds/delta` | integrationFeedDelta | The delta feed (0.15.9575) |
| GET | `/integration/feeds/tombstones` | integrationFeedTombstones | The tombstone feed (0.15.9575) |
| GET | `/integration/graph` | integrationGraph | The register/ERP relation graph (0.15.9919, G8) |
| GET | `/integration/health` | integrationHealth | The health of every live link, with the credential-expiry radar (0.15.9575) |
| GET | `/integration/journal` | integrationJournal | One feed of runs, deliveries and conflicts (0.15.9579) |
| GET | `/integration/links` | listIntegrationLinksOps | The links (operations view) |
| GET | `/integration/links/{id}/health` | integrationLinkHealth | The health of one link |
| POST | `/integration/links/{id}/pause` | integrationPauseLink | Pause a link (0.15.9924) |
| GET | `/integration/links/{id}/policies` | integrationLinkPolicies | The operating policies of a link (0.15.9926) |
| PUT | `/integration/links/{id}/policies` | integrationSaveLinkPolicies | Save the operating policies of a link (0.15.9926) |
| POST | `/integration/links/{id}/reconcile` | integrationReconcile | Reconcile a register against an ERP snapshot (0.15.9577) |
| POST | `/integration/links/{id}/run-now` | integrationRunNow | Queue a run now |
| POST | `/integration/links/{id}/silence` | integrationSilenceLink | Silence a link's health alerts (0.15.9925) |
| GET | `/integration/ownership` | listIntegrationOwnership | The field ownership rows (0.15.9920) |
| PUT | `/integration/ownership` | saveIntegrationOwnership | Set the owner of a register field (0.15.9921) |
| GET | `/integration/reconciliation` | listIntegrationReconciliation | The reconciliation rows of a link (0.15.9918) |
| GET | `/integration/record-refs` | integrationRecordRefs | The external keys of the records under a link (0.15.9571) |
| GET | `/integration/records/{id}/provenance` | integrationProvenance | Which source wrote which field of the record (0.15.9571) |
| GET | `/integration/runs` | listIntegrationRuns | The runs of a link (0.15.9570) |
| POST | `/integration/runs/{id}/rollback` | integrationRollback | Roll back a run (compensating, never time travel) |
| GET | `/integration/runs/{id}/rollback-preview` | integrationRollbackPreview | What a rollback of this run would cancel (0.15.9577) |

## integrations

| Method | Path | Operation | Summary |
|---|---|---|---|
| POST | `/integrations/esign/callback` | esignCallback | The e-signature provider callback (public, HMAC-signed) |
| GET | `/integrations/esign/envelopes` | listEsignEnvelopes | The e-signature envelopes |
| POST | `/integrations/esign/envelopes` | createEsignEnvelope | Create an e-signature envelope (reason, audited) |
| GET | `/integrations/esign/envelopes/{envelope_id}` | getEsignEnvelope | One e-signature envelope |
| POST | `/integrations/esign/envelopes/{envelope_id}/send` | sendEsignEnvelope | Send an e-signature envelope to its signers |
| GET | `/integrations/github/links` | getGithubLinks | The PRs linked to a task or a register record |
| POST | `/integrations/github/webhook` | githubWebhook | The GitHub webhook (public, signed deliveries only) |
| POST | `/integrations/sync/{kind}/webhook` | syncWebhook | Inbound ERP/tracker sync webhook (public, HMAC-signed) |
| POST | `/integrations/teams/webhook` | teamsWebhook | Inbound team channel webhook (public, HMAC-signed) |
| GET | `/releases` | listReleases | The releases |
| POST | `/releases` | createRelease | Create a release (reason, audited) |
| GET | `/releases/hub` | getReleaseHub | The release hub |
| PUT | `/releases/{release_id}` | updateRelease | Update a release (reason, audited) |
| POST | `/releases/{release_id}/items` | saveReleaseItem | Add or update one item of a release (reason, audited) |
| GET | `/scim/v2/Groups` | scimListGroups | SCIM 2.0 - the groups (bearer token, public) |
| GET | `/scim/v2/Users` | scimListUsers | SCIM 2.0 - list users (bearer token, public) |
| POST | `/scim/v2/Users` | scimCreateUser | SCIM 2.0 - create or upsert a user (bearer token, public) |
| GET | `/scim/v2/Users/{id}` | scimGetUser | SCIM 2.0 - one user (bearer token, public) |
| PUT | `/scim/v2/Users/{id}` | scimReplaceUser | SCIM 2.0 - replace a user (bearer token, public) |
| PATCH | `/scim/v2/Users/{id}` | scimPatchUser | SCIM 2.0 PATCH of one provisioned user (deprovision or reactivate, migration 8109) |
| DELETE | `/scim/v2/Users/{id}` | scimDeactivateUser | SCIM 2.0 - deactivate a user (bearer token, public; never deletes) |

## invitations

| Method | Path | Operation | Summary |
|---|---|---|---|
| GET | `/invitations/{token}` | getInvitationByToken | What the accept page shows for an invitation link (public, no session) |
| POST | `/invitations/{token}/accept` | acceptInvitation | Choose a password and create the account (public, no session) |

## knowledge-base

| Method | Path | Operation | Summary |
|---|---|---|---|
| GET | `/knowledge-base/articles` | listKnowledgeBaseArticles | The Knowledge Base pages the caller may read (titles and summaries) |
| POST | `/knowledge-base/articles` | createKnowledgeBaseArticle | Write a new page (a draft; reason, audited) |
| GET | `/knowledge-base/articles/{id}` | getKnowledgeBaseArticle | One page with its body and the files the caller may read |
| PUT | `/knowledge-base/articles/{id}` | updateKnowledgeBaseArticle | Change a page (reason, If-Match, audited) |
| POST | `/knowledge-base/articles/{id}/files` | attachKnowledgeBaseFile | Attach a Document Library file to a page (reason, audited) |
| DELETE | `/knowledge-base/articles/{id}/files/{file_id}` | detachKnowledgeBaseFile | Remove an attached file from a page (reason, audited) |
| PUT | `/knowledge-base/articles/{id}/governance` | setKnowledgeGovernance | Set owner, review and expiry dates, conflicts; approve, revoke or restore (reason, If-Match, audited) |
| GET | `/knowledge-base/articles/{id}/revisions` | listKnowledgeBaseRevisions | The change history of a page, newest first |
| POST | `/knowledge-base/articles/{id}/status` | setKnowledgeBaseArticleStatus | Publish, unpublish, archive or restore a page (reason, If-Match, audited) |
| GET | `/knowledge-base/governance/citable` | listKnowledgeGovernanceCitable | The indexing and citation gate |
| GET | `/knowledge-base/governance/deindex` | listKnowledgeGovernanceDeindex | Every source an indexer must drop |
| POST | `/knowledge-base/governance/evaluate` | evaluateKnowledgeGovernance | Governance verdicts from the stored settings |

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
| POST | `/connect-mobile/sync/actions` | sendConnectMobileSyncActions | Send queued offline actions (0.15.9732) |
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

## media-annotations

| Method | Path | Operation | Summary |
|---|---|---|---|
| GET | `/media/annotations` | listMediaAnnotations | The pins of one stored media item (0.15.4266) |
| POST | `/media/annotations` | addMediaAnnotation | Pin feedback on a stored image or PDF (0.15.4266) |
| GET | `/media/annotations/{id}` | getMediaAnnotation | One pin with its approval rounds (0.15.4266) |
| POST | `/media/annotations/{id}/decide` | decideMediaAnnotation | An approval-round decision on a pin (0.15.4266) |
| POST | `/media/annotations/{id}/link-task` | linkTaskMediaAnnotation | Attach a task to a pin (0.15.4266) |
| POST | `/media/annotations/{id}/resolve` | resolveMediaAnnotation | Close or reopen a pin without an approval decision (0.15.4266) |

## meetings

| Method | Path | Operation | Summary |
|---|---|---|---|
| POST | `/me/presence` | touchMyPresence | The presence heartbeat |
| PUT | `/me/presence` | setMyPresence | Set my availability status |
| GET | `/meetings` | listMeetings | My meetings, most recent start first |
| POST | `/meetings` | createMeeting | Create a meeting and invite the participants |
| POST | `/meetings/decisions/{decision_id}/task` | linkMeetingDecisionTask | Link a decision to an existing task |
| GET | `/meetings/features` | getMeetingsFeatures | The meetings switch and its options |
| GET | `/meetings/presence` | getPresenceOf | The availability status of the given users |
| GET | `/meetings/site/{site_id}/minutes` | listSiteMinutes | The meetings of a site for any site viewer |
| GET | `/meetings/{meeting_id}` | getMeeting | One meeting with participants, minutes and decisions |
| PATCH | `/meetings/{meeting_id}` | updateMeeting | Change a meeting |
| POST | `/meetings/{meeting_id}/cancel` | cancelMeeting | Cancel a meeting |
| POST | `/meetings/{meeting_id}/decisions` | addMeetingDecision | Record a decision of the meeting |
| PUT | `/meetings/{meeting_id}/minutes` | setMeetingMinutes | Write the minutes |
| POST | `/meetings/{meeting_id}/respond` | respondMeeting | Answer an invitation (RSVP) |
| GET | `/meetings/{meeting_id}/site-view` | getSiteMeetingView | One meeting of a site with its minutes, for any site viewer |

## messages

| Method | Path | Operation | Summary |
|---|---|---|---|
| PATCH | `/connect/advanced/actions/{id}` | updateMeetingAction | Update/link a meeting action item |
| POST | `/connect/advanced/actions/{id}/confirm` | confirmAction | Confirm/edit a proposed meeting action |
| POST | `/connect/advanced/actions/{id}/reject` | rejectAction | Reject a proposed meeting action |
| GET | `/connect/advanced/analytics/overview` | analyticsOverview | Channel analytics overview (moderator) |
| POST | `/connect/advanced/context/open` | openContextThread | Open a thread from a record/site/task/report context |
| GET | `/connect/advanced/context/threads` | contextThreads | Timeline lookup of threads by context |
| GET | `/connect/advanced/e2e/keys` | listE2eKeys | My device keys |
| POST | `/connect/advanced/e2e/keys` | registerE2eKey | Register a device public-key fingerprint |
| DELETE | `/connect/advanced/e2e/keys/{id}` | revokeE2eKey | Revoke a device key |
| POST | `/connect/advanced/ediscovery/export` | exportEdiscovery | eDiscovery export consuming legal hold |
| POST | `/connect/advanced/ediscovery/search` | ediscoverySearch | Permissioned eDiscovery search counts |
| GET | `/connect/advanced/features` | getConnectAdvancedFeatures | The advanced switches and options |
| POST | `/connect/advanced/meetings/artifacts/retention-sweep` | artifactRetentionSweep | Run the meeting-artifact retention sweep |
| GET | `/connect/advanced/meetings/artifacts/search` | searchArtifacts | Search meeting artifacts (participant-scoped) |
| POST | `/connect/advanced/meetings/artifacts/{id}/redact` | redactArtifact | Redact terms from a meeting artifact |
| GET | `/connect/advanced/meetings/{id}/actions` | listMeetingActions | Meeting action items |
| POST | `/connect/advanced/meetings/{id}/actions` | addMeetingAction | Add a meeting action item |
| POST | `/connect/advanced/meetings/{id}/actions/extract` | extractActions | Extract proposed actions/decisions from an artifact |
| GET | `/connect/advanced/meetings/{id}/artifacts` | listMeetingArtifacts | Meeting artifacts |
| POST | `/connect/advanced/meetings/{id}/artifacts` | addMeetingArtifact | Add a recording/transcript/notes artifact |
| POST | `/connect/advanced/meetings/{id}/summary` | meetingSummary | Store summary/decisions from a transcript or notes artifact |
| POST | `/connect/advanced/meetings/{id}/transcript` | addTranscript | Add a transcript with speaker/timestamp segments |
| POST | `/connect/advanced/messages/edit-history/sweep` | editHistorySweep | Run the edit-history retention sweep |
| POST | `/connect/advanced/messages/{id}/dlp-scan` | dlpScanMessage | Scan a message and its attachments (DLP) |
| GET | `/connect/advanced/messages/{id}/edit-history` | messageEditHistory | Message edit history |
| POST | `/connect/advanced/messages/{id}/report` | reportMessage | Report a message for moderation |
| GET | `/connect/advanced/moderation/repeat-offenders` | repeatOffenders | Repeat-offender view (moderator) |
| POST | `/connect/advanced/project-channels/ensure` | ensureProjectChannel | Create or reuse the project channel of a site |
| POST | `/connect/advanced/project-channels/lifecycle` | projectChannelLifecycle | Project channel membership sync/rename/archive/reopen |
| GET | `/connect/advanced/reports` | listMessageReports | Moderation queue |
| POST | `/connect/advanced/reports/{id}/appeal` | appealReport | Appeal a moderation action |
| POST | `/connect/advanced/reports/{id}/appeal-decide` | decideAppeal | Decide a moderation appeal |
| POST | `/connect/advanced/reports/{id}/resolve` | resolveMessageReport | Resolve a report (hide/restore/dismiss) |
| GET | `/connect/advanced/threads/{id}/analytics` | channelAnalytics | Channel analytics |
| GET | `/connect/advanced/threads/{id}/boundary` | threadBoundary | The E2E boundary of a thread |
| GET | `/connect/advanced/threads/{id}/context` | listThreadContext | Thread context links |
| POST | `/connect/advanced/threads/{id}/context` | attachThreadContext | Attach a context link to a thread |
| POST | `/connect/advanced/threads/{id}/encryption` | setThreadEncryption | Set the thread encryption boundary |
| POST | `/connect/advanced/threads/{id}/report` | reportThread | Report a channel/thread |
| GET | `/connect/ask/features` | getAskFeatures | The Ask switch, the caps and the module scope |
| POST | `/connect/ask/questions` | askQuestion | Ask a question |
| GET | `/connect/ask/threads` | listAskThreads | My Ask conversations |
| DELETE | `/connect/ask/threads/{id}` | dropAskThread | Delete one of my Ask conversations |
| GET | `/connect/ask/threads/{id}/messages` | listAskMessages | The messages of one of my Ask conversations |
| POST | `/connect/ask/threads/{id}/share` | shareAskAnswer | Share an answer into a Connect thread |
| POST | `/messages/actions/{message_id}/forward` | forwardMessage | Forward a message to another user |
| POST | `/messages/actions/{message_id}/pin` | pinMessage | Pin or unpin a message in its thread |
| POST | `/messages/actions/{message_id}/reactions` | reactToMessage | React to a message |
| DELETE | `/messages/actions/{message_id}/reactions` | removeMyReaction | Remove my reaction from a message |
| POST | `/messages/actions/{message_id}/read` | markMessageRead | Stamp one message read by me |
| POST | `/messages/actions/{message_id}/task-proposals` | proposeTaskFromMessage | Propose a task from this message |
| POST | `/messages/actions/{message_id}/thread` | startChannelThread | Start (or open) the thread of a channel flow message |
| POST | `/messages/attachments` | uploadStagedChatAttachment | Stage a file for the first message of a thread not yet started |
| GET | `/messages/attachments/{attachment_id}/download` | downloadMessageAttachment | Download a message attachment (participants only, audited) |
| GET | `/messages/channel-threads/features` | getConnectChannelThreadsFeatures | The channel-threads switch, the auto-follow switches and the panel cap |
| POST | `/messages/channels` | startMessageChannel | Start a channel with at least two other people |
| GET | `/messages/channels/features` | getChannelsFeatures | The channels switch and its options |
| GET | `/messages/channels/{channel_id}/threads` | listChannelThreads | A channel's thread roots |
| GET | `/messages/contacts` | getMessageContacts | Who I may start a thread with |
| GET | `/messages/drafts/features` | getDraftFeatures | The drafts switch, the character cap and the save debounce |
| POST | `/messages/external-in` | receiveExternalMail | The mail gateway posts a guest reply here (public) |
| POST | `/messages/external/accept` | acceptExternalInvite | Accept an external-channel guest invite (public) |
| GET | `/messages/external/features` | getExternalFeatures | The external-channels switch and its limits |
| POST | `/messages/external/invites/{invite_id}/revoke` | revokeExternalInvite | Revoke a live external-channel invite |
| GET | `/messages/features` | getMessagingFeatures | The open-messaging switch and its options, for the composer |
| GET | `/messages/link-previews/features` | getLinkPreviewFeatures | The link-previews switch, the caps and the lists |
| GET | `/messages/pins/features` | getConnectPinsFeatures | The pins switch and caps |
| GET | `/messages/presence/features` | getConnectPresenceFeatures | The presence switch, the thresholds and the visibility defaults |
| GET | `/messages/reactions/features` | getReactionsFeatures | The reactions switch and the emoji set |
| GET | `/messages/search` | searchMessages | Chat search over the messages of my threads (door-backed) |
| GET | `/messages/search/features` | getConnectSearchFeatures | The chat search switch and paging options |
| GET | `/messages/task-proposals-for-task/{task_id}` | taskProposalSources | The source messages of a task |
| POST | `/messages/task-proposals/{proposal_id}/link-task` | linkTaskProposal | Link a pending proposal to an existing task |
| POST | `/messages/task-proposals/{proposal_id}/withdraw` | withdrawTaskProposal | Withdraw a pending proposal (the proposer) |
| GET | `/messages/threads` | listMessageThreads | My threads, most recent activity first |
| POST | `/messages/threads` | startMessageThread | Start a thread with my manager, one of my reports, or (System Admin) anyone |
| GET | `/messages/threads/{thread_id}` | getMessageThread | One thread, the original message first, then the replies newest first |
| PATCH | `/messages/threads/{thread_id}` | renameChannel | Rename a channel |
| POST | `/messages/threads/{thread_id}/archive` | archiveChannel | Archive or restore a channel |
| POST | `/messages/threads/{thread_id}/attachments` | uploadChatAttachment | Upload a file for this thread |
| GET | `/messages/threads/{thread_id}/attachments/{attachment_id}` | downloadChatAttachment | Download a linked attachment of this thread |
| PUT | `/messages/threads/{thread_id}/draft` | putMessageDraft | Save (or, an empty body, clear) my draft of a thread |
| GET | `/messages/threads/{thread_id}/external` | getExternalChannelGuests | The channel''s guests and invites (the members tab) |
| DELETE | `/messages/threads/{thread_id}/external/guests/{user_id}` | removeExternalGuest | Remove a guest from the channel |
| POST | `/messages/threads/{thread_id}/external/invites` | inviteExternalGuest | Invite a guest by email |
| POST | `/messages/threads/{thread_id}/follow` | followMessageThread | Follow or unfollow a channel thread |
| POST | `/messages/threads/{thread_id}/leave` | leaveChannel | Leave a channel myself |
| POST | `/messages/threads/{thread_id}/members` | addChannelMember | Add a member to a channel |
| DELETE | `/messages/threads/{thread_id}/members/{user_id}` | removeChannelMember | Remove a member from a channel |
| POST | `/messages/threads/{thread_id}/pin` | pinMessageThread | Pin or unpin a thread in my own list |
| PUT | `/messages/threads/{thread_id}/prefs` | setThreadPrefs | Mute a thread for me (optionally until a time) |
| POST | `/messages/threads/{thread_id}/read` | markMessageThreadRead | Mark a thread read for me |
| POST | `/messages/threads/{thread_id}/replies` | replyToMessageThread | Reply in a thread (participants only) |
| GET | `/messages/threads/{thread_id}/task-proposals` | listTaskProposals | The task proposals of a thread, newest first |
| POST | `/messages/uploads` | uploadMessageAttachment | Upload one file for a later message |
| PATCH | `/messages/{message_id}` | editMessage | Edit my message inside the edit window |
| DELETE | `/messages/{message_id}` | deleteMessage | Delete my message inside the delete window (a tombstone stays) |
| POST | `/messages/{message_id}/link-previews/hide` | hideLinkPreview | Remove a preview card from my message for everyone, or bring it back |

## mfa-exemption

| Method | Path | Operation | Summary |
|---|---|---|---|
| GET | `/users/{user_id}/mfa-exemption` | getMfaExemption | MFA exemption of a user |
| PUT | `/users/{user_id}/mfa-exemption` | setMfaExemption | Exempt a user from PMO/PMIS MFA requirement (step-up) |
| POST | `/users/{user_id}/mfa-exemption/revoke` | revokeMfaExemption | Clear the exemption (step-up) |

## notifications

| Method | Path | Operation | Summary |
|---|---|---|---|
| GET | `/admin/mail/transport` | getMailTransportSetting | the stored SMTP settings (sealed dormant store, migration 12225) |
| PUT | `/admin/mail/transport` | saveMailTransportSetting | Save the stored SMTP settings (admin.settings, reason, audited) |
| GET | `/admin/notification-alert-dedupe` | getNotificationAlertDedupe | Repeated-alert grouping switches (System Admin) |
| PUT | `/admin/notification-alert-dedupe` | setNotificationAlertDedupe | Change the switches (audited, reason required) |
| GET | `/admin/notification-channel-failure` | getNotificationChannelFailure | Channel-failure feed to escalation switches (System Admin) |
| PUT | `/admin/notification-channel-failure` | setNotificationChannelFailure | Change the switches (audited, reason required) |
| GET | `/admin/notification-escalation` | getNotificationEscalation | Notify-only escalation steps (System Admin) |
| PUT | `/admin/notification-escalation` | setNotificationEscalation | Replace the escalation steps (audited, reason required) |
| GET | `/admin/notification-personal` | getNotificationPersonalSettings | Org switches of the personal notification layer (System Admin) |
| PUT | `/admin/notification-personal` | setNotificationPersonalSettings | Change the org switches (audited, reason required) |
| GET | `/admin/notification-quiet-summary` | getNotificationQuietSummary | Quiet-time summary and channel digest switches (System Admin) |
| PUT | `/admin/notification-quiet-summary` | setNotificationQuietSummary | Change the switches (audited, reason required) |
| GET | `/admin/web-push` | getAdminWebPush | Web Push on or off, with counts (System Admin) |
| GET | `/admin/web-push/transport` | getWebPushTransportSetting | the stored VAPID settings (sealed dormant store, migration 12225) |
| PUT | `/admin/web-push/transport` | saveWebPushTransportSetting | Save the stored VAPID settings (admin.settings, reason, audited) |
| GET | `/connect-mobile/app-releases` | listConnectMobileAppReleases | Enabled Connect Mobile app releases for download (0.15.9732) |
| GET | `/connect-mobile/devices` | listConnectMobileDevices | My registered Connect Mobile devices (0.15.9732) |
| POST | `/connect-mobile/push/register` | registerConnectMobileDevice | Register this device for Connect Mobile push (0.15.9732) |
| POST | `/connect-mobile/push/unregister` | unregisterConnectMobileDevice | Unregister this device from Connect Mobile push (0.15.9732) |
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
| POST | `/notifications/conflict-resolution` | resolveOfflineConflict | Audit an offline conflict resolution and notify the record owner (0.15.12086) |
| GET | `/notifications/initiation-communications/ai-drafts` | listInitiationCommunicationsDrafts | List saved initiation communications AI drafts (12224) |
| POST | `/notifications/initiation-communications/ai-drafts` | createInitiationCommunicationsDraft | Save a governed initiation communications AI draft (INIT-AI, 12224) |
| GET | `/notifications/initiation-communications/ai-drafts/{id}` | getInitiationCommunicationsDraft | One saved initiation communications AI draft (12224) |
| POST | `/notifications/initiation-communications/ai-drafts/{id}/transition` | transitionInitiationCommunicationsDraft | Review, approve, reject or undo an initiation communications AI draft (12224) |
| POST | `/notifications/initiation-communications/assess` | assessInitiationCommunications | Assess the initiation Communications/Stakeholder plan, dry (INIT-04) |
| POST | `/notifications/pmi-communications/dispatch` | dispatchPmiCommunications | Dispatch a PMI/PRINCE2 communication event (0.15.12112) |
| POST | `/notifications/pmi-communications/plan` | planPmiCommunications | Plan a PMI/PRINCE2 communication event, dry (0.15.12112) |
| POST | `/notifications/read-all` | markAllNotificationsRead | Mark all as read |
| POST | `/notifications/{notification_id}/read` | markNotificationRead | Mark one as read |
| POST | `/notifications/{notification_id}/snooze` | snoozeNotification | Hide a notification until a date (0.4.10, X1) |
| POST | `/notifications/{notification_id}/unread` | markNotificationUnread | Mark one as unread (0.4.10, X1) |
| PUT | `/registers/{register_key}/records/{record_id}/follow` | followRegisterRecord | Follow a register record (0.4.10, X2) |
| DELETE | `/registers/{register_key}/records/{record_id}/follow` | unfollowRegisterRecord | Stop following a register record (0.4.10, X2) |
| GET | `/settings/pmi-communications` | getPmiCommunicationsSettings | PMI/PRINCE2 communications settings (0.15.12112) |
| PUT | `/settings/pmi-communications` | putPmiCommunicationsSettings | Save PMI/PRINCE2 communications settings (0.15.12112) |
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

## pmo

| Method | Path | Operation | Summary |
|---|---|---|---|
| GET | `/pmo-business-cases` | listPmoBusinessCasesWithEconomics | List business cases with economics, leakage and PIR verdicts (11624) |
| POST | `/pmo-business-cases` | createPmoBusinessCase | Create a draft business case (step-up, reason, audited) (step-up) |
| GET | `/pmo-business-cases/ai-drafts` | listPmoAiDrafts | List AI drafts for business cases, plans and documents (proposal only) |
| POST | `/pmo-business-cases/ai-drafts` | createPmoAiDraft | Create an AI draft (authorised context, place, values, attributes, relations, owner, dates, evidence, sources, diff; idempotent; no commitment, sending or approval) |
| POST | `/pmo-business-cases/ai-drafts/{id}/decide` | decidePmoAiDraft | Review, approve (never the creator), reject, apply after approval, or undo an AI draft |
| GET | `/pmo-business-cases/benefit-dashboard` | pmoBenefitDashboard | PMO benefit dashboard (expected, realised and deviation per case and benefit) |
| GET | `/pmo-business-cases/leakage-register` | getPmoBenefitsLeakageRegister | Benefits-register leakage per portfolio (11624) |
| GET | `/pmo-business-cases/{id}` | getPmoBusinessCase | One business case with economics, leakage, PIR and completeness errors (11624) |
| PUT | `/pmo-business-cases/{id}` | updatePmoBusinessCase | Edit a draft or rejected business case (step-up, reason, If-Match, audited) (step-up) |
| POST | `/pmo-business-cases/{id}/decide` | decidePmoBusinessCase | Submit, approve, reject or close the PIR (step-up, reason, If-Match, audited) (step-up) |
| GET | `/pmo-demands` | listPmoDemands | List project demands (PMO-02) |
| POST | `/pmo-demands` | submitPmoDemand | Submit a project demand for a site (PMO-02) |
| GET | `/pmo-demands/{id}` | getPmoDemand | One project demand with its per-criterion scores (PMO-02) |
| POST | `/pmo-demands/{id}/decide` | decidePmoDemand | Accept, defer or reject a demand (step-up, reason, If-Match, audited) (step-up) |
| POST | `/pmo-demands/{id}/score` | scorePmoDemand | Score a demand against the criteria in force (step-up, reason, If-Match, audited) (step-up) |
| POST | `/pmo-demands/{id}/withdraw` | withdrawPmoDemand | Withdraw an own demand (PMO-02) |
| POST | `/pmo-features/ai/assist-links` | linkPmoAiAssist | Link an assistant turn to an ask call (reason, audited) |
| POST | `/pmo-features/ai/assistant` | runPmoAiAssistant | Ask the PMO assistant (reason, audited) |
| GET | `/pmo-features/ai/forecasts` | getPmoAiForecasts | The AI forecasts (0.15.9690) |
| POST | `/pmo-features/ai/forecasts` | savePmoAiForecast | Save an AI forecast (reason, audited) |
| POST | `/pmo-features/ai/forecasts/compute` | computePmoAiForecast | Compute an AI forecast (reason, audited) |
| GET | `/pmo-features/ai/next-actions` | getPmoAiNextActions | The next-best actions (0.15.9690) |
| POST | `/pmo-features/ai/next-actions` | createPmoAiNextAction | Create a next-best action (reason, audited) |
| PUT | `/pmo-features/ai/next-actions/{id}` | setPmoAiNextAction | Save a next-best action (reason, If-Match, audited) |
| GET | `/pmo-features/audit-packages` | getPmoAuditPackages | The audit packages (0.15.9690) |
| POST | `/pmo-features/audit-packages` | buildPmoAuditPackage | Build an audit package (reason, audited) |
| GET | `/pmo-features/audit-packages/{id}` | getPmoAuditPackage | One audit package with its items (0.15.9690) |
| POST | `/pmo-features/audit-packages/{id}/seal` | sealPmoAuditPackage | Seal an audit package (reason, audited) |
| GET | `/pmo-features/benefits/rollup` | getPmoBenefitsRollup | The benefits rollups (0.15.9690) |
| POST | `/pmo-features/benefits/rollup` | computePmoBenefitsRollup | Compute a benefits rollup (reason, audited) |
| POST | `/pmo-features/capacity/allocations` | savePmoCapacityAllocation | Save a capacity allocation (reason, audited) |
| POST | `/pmo-features/capacity/forecast` | createPmoResourceForecast | Create a resource forecast (reason, audited) |
| GET | `/pmo-features/capacity/forecasts` | getPmoCapacityForecasts | The resource forecasts of a portfolio (0.15.9690) |
| GET | `/pmo-features/capacity/heatmap` | getPmoCapacityHeatmaps | The capacity heatmaps of a portfolio (0.15.9690) |
| POST | `/pmo-features/capacity/heatmap/compute` | computePmoCapacityHeatmap | Compute a capacity heatmap (reason, audited) |
| GET | `/pmo-features/change-boards` | getPmoChangeBoards | The change control boards (0.15.9690) |
| POST | `/pmo-features/change-boards` | createPmoChangeBoard | Create a change control board (reason, audited) |
| POST | `/pmo-features/change-boards/{id}/members` | savePmoCcbMember | Save a CCB member (reason, audited) |
| GET | `/pmo-features/change-log` | getPmoChangeLog | The portfolio change log (0.15.9690) |
| GET | `/pmo-features/changes` | getPmoChanges | The change requests (0.15.9690) |
| POST | `/pmo-features/changes` | createPmoChange | Create a change request (reason, audited) |
| POST | `/pmo-features/changes/enforce` | enforcePmoGate | Enforce a Kill/Hold decision (reason, audited) |
| POST | `/pmo-features/changes/refreeze` | refreezePmoBaseline | Re-freeze a baseline (reason, audited) |
| GET | `/pmo-features/changes/{id}` | getPmoChange | One change request with its decisions (0.15.9690) |
| PUT | `/pmo-features/changes/{id}` | setPmoChange | Save a change request (reason, If-Match, audited) |
| POST | `/pmo-features/changes/{id}/decide` | decidePmoChange | Decide a change request (reason, audited) |
| GET | `/pmo-features/comments` | getPmoComments | The comments linked to a PMO record (0.15.9690) |
| POST | `/pmo-features/comments` | linkPmoComment | Link a comment to a PMO record (reason, audited) |
| GET | `/pmo-features/communication-plans` | getPmoCommunicationPlans | The communication plans (0.15.9690) |
| POST | `/pmo-features/communication-plans` | createPmoCommunicationPlan | Create a communication plan (reason, audited) |
| PUT | `/pmo-features/communication-plans/{id}` | setPmoCommunicationPlan | Save a communication plan (reason, If-Match, audited) |
| POST | `/pmo-features/communication-plans/{id}/items` | createPmoCommunicationItem | Create a communication item (reason, audited) |
| GET | `/pmo-features/controlled-documents` | getPmoControlledDocuments | The controlled documents (0.15.9690) |
| POST | `/pmo-features/controlled-documents` | createPmoControlledDocument | Create a controlled document (reason, audited) |
| PUT | `/pmo-features/controlled-documents/{id}` | setPmoControlledDocument | Save a controlled document (reason, If-Match, audited) |
| GET | `/pmo-features/dependencies` | getPmoDependencies | The cross-project dependencies the caller may view (0.15.9690) |
| POST | `/pmo-features/dependencies` | createPmoDependency | Create a cross-project dependency (reason, audited) |
| GET | `/pmo-features/dependencies/board` | getPmoDependencyBoard | The dependencies board (0.15.9690) |
| GET | `/pmo-features/dependencies/{id}` | getPmoDependency | One dependency with its impacts (0.15.9690) |
| PUT | `/pmo-features/dependencies/{id}` | setPmoDependency | Save a dependency (reason, If-Match, audited) |
| GET | `/pmo-features/dependencies/{id}/closure` | getPmoDependencyClosure | The transitive closure of a dependency (0.15.9690) |
| POST | `/pmo-features/dependencies/{id}/propagate` | propagatePmoDependency | Propagate a dependency impact (reason, audited) |
| GET | `/pmo-features/gate-evidence` | getPmoGateEvidence | The gate evidence (0.15.9690) |
| POST | `/pmo-features/gate-evidence` | savePmoGateEvidence | Save gate evidence (reason, audited) |
| POST | `/pmo-features/initiation/communications/release` | pmoFeaturesInitiationCommunicationRelease | Release a planned initiation communication to its stakeholders |
| POST | `/pmo-features/initiation/context-apply` | pmoFeaturesInitiationContextApply | Apply the initiation context live through the existing doors |
| POST | `/pmo-features/initiation/context-assess` | pmoFeaturesInitiationContextAssess | Assess the initiation stakeholder/configuration/change context (compute only) |
| POST | `/pmo-features/initiation/context/{id}/undo` | pmoFeaturesInitiationContextUndo | Undo a live initiation apply before any change decision |
| GET | `/pmo-features/lessons` | getPmoLessons | The lessons learned (0.15.9690) |
| POST | `/pmo-features/lessons` | createPmoLesson | Create a lesson (reason, audited) |
| GET | `/pmo-features/lessons/required` | getPmoLessonRequired | Whether a lesson is mandatory (0.15.9690) |
| POST | `/pmo-features/lessons/suggestions/{id}/status` | setPmoLessonSuggestionStatus | Set a lesson suggestion status (reason, audited) |
| PUT | `/pmo-features/lessons/{id}` | setPmoLesson | Save a lesson (reason, If-Match, audited) |
| POST | `/pmo-features/lessons/{id}/suggest` | suggestPmoLesson | Suggest a lesson for a project (reason, audited) |
| GET | `/pmo-features/monte-carlo/runs` | getPmoMonteCarloRuns | The Monte Carlo runs of a portfolio (0.15.9690) |
| POST | `/pmo-features/monte-carlo/runs` | createPmoMonteCarloRun | Create a portfolio Monte Carlo run (reason, audited) |
| GET | `/pmo-features/monte-carlo/runs/{id}` | getPmoMonteCarloRun | One Monte Carlo run with its inputs and results (0.15.9690) |
| GET | `/pmo-features/optimization-runs/{id}` | getPmoOptimizationRun | One optimization run (0.15.9690) |
| POST | `/pmo-features/plc-change/assess` | pmoFeaturesPlcChangeAssess | Assess a PLC change/feasibility case with optional INIT-07 governance links (compute only) |
| POST | `/pmo-features/portal/grants` | savePmoPortalGrant | Save a portal grant (reason, audited) |
| GET | `/pmo-features/portal/view` | getPmoPortalView | The executive/funder portal view (0.15.9690) |
| GET | `/pmo-features/programmes` | getPmoProgrammes | The programmes the caller may view (0.15.9690) |
| POST | `/pmo-features/programmes` | createPmoProgramme | Create a programme (reason, audited) |
| GET | `/pmo-features/programmes/{id}` | getPmoProgramme | One programme with its projects (0.15.9690) |
| PUT | `/pmo-features/programmes/{id}` | setPmoProgramme | Save a programme (reason, If-Match, audited) |
| POST | `/pmo-features/programmes/{id}/projects` | addPmoProgrammeProject | Add a project to a programme (reason, audited) |
| POST | `/pmo-features/programmes/{id}/projects/remove` | removePmoProgrammeProject | Remove a project from a programme (reason, audited) |
| GET | `/pmo-features/programmes/{id}/rollup` | getPmoProgrammeRollup | A programme rollup (0.15.9690) |
| GET | `/pmo-features/refs` | getPmoFeaturesRefs | The PMO features dependency record (0.15.9690) |
| GET | `/pmo-features/roadmap` | getPmoRoadmap | The portfolio roadmap (0.15.9690) |
| POST | `/pmo-features/roadmap/items` | createPmoRoadmapItem | Create a roadmap item (reason, audited) |
| PUT | `/pmo-features/roadmap/items/{id}` | setPmoRoadmapItem | Save a roadmap item (reason, If-Match, audited) |
| POST | `/pmo-features/roadmap/scenarios` | createPmoRoadmapScenario | Create a roadmap scenario (reason, audited) |
| POST | `/pmo-features/roadmap/scenarios/{id}/apply` | applyPmoRoadmapScenario | Apply a roadmap scenario (reason, audited) |
| POST | `/pmo-features/roadmap/scenarios/{id}/moves` | savePmoRoadmapMove | Save a roadmap move (reason, audited) |
| GET | `/pmo-features/scenarios` | getPmoScenarios | The portfolio scenarios (0.15.9690) |
| POST | `/pmo-features/scenarios` | createPmoPortfolioScenario | Create a portfolio scenario (reason, audited) |
| GET | `/pmo-features/scenarios/{id}` | getPmoPortfolioScenario | One portfolio scenario with its projects and runs (0.15.9690) |
| PUT | `/pmo-features/scenarios/{id}` | setPmoScenario | Save a portfolio scenario (reason, If-Match, audited) |
| POST | `/pmo-features/scenarios/{id}/optimize` | optimizePmoScenario | Optimize a portfolio scenario (reason, audited) |
| POST | `/pmo-features/scenarios/{id}/projects` | savePmoScenarioProject | Save a scenario project (reason, audited) |
| GET | `/pmo-features/stakeholder-map` | getPmoStakeholderMap | The stakeholder influence/interest map (0.15.9690) |
| GET | `/pmo-features/stakeholders` | getPmoStakeholders | The stakeholders (0.15.9690) |
| POST | `/pmo-features/stakeholders` | createPmoStakeholder | Create a stakeholder (reason, audited) |
| PUT | `/pmo-features/stakeholders/{id}` | setPmoStakeholder | Save a stakeholder (reason, If-Match, audited) |
| GET | `/pmo-funding-scenarios` | listPmoFundingScenarios | List funding scenarios (PMO-02) |
| POST | `/pmo-funding-scenarios` | savePmoFundingScenario | Create or update a funding scenario (step-up, reason, If-Match on update, audited) (step-up) |
| GET | `/pmo-funding-scenarios/{id}` | getPmoFundingScenario | One funding scenario with its computed allocation (PMO-02) |
| POST | `/pmo-reports/metrics/telecom/compute` | computeTelecomMetrics | Compute the twelve telecom metric keys |
| GET | `/pmo/alerts` | getPmoAlerts | The PMO alerts of one portfolio, with the alerts strip (0.15.9643) |
| GET | `/pmo/allocation-simulations` | listPmoAllocationSimulations | The saved allocation simulations (0.15.9669) |
| POST | `/pmo/allocation-simulations` | savePmoAllocationSimulation | Save an allocation simulation (0.15.9669) |
| GET | `/pmo/allocation-simulations/{id}` | getPmoAllocationSimulation | One saved allocation simulation (0.15.9669) |
| PUT | `/pmo/allocation-simulations/{id}` | updatePmoAllocationSimulation | Update a saved allocation simulation (0.15.9669) |
| DELETE | `/pmo/allocation-simulations/{id}` | hidePmoAllocationSimulation | Hide a saved allocation simulation (0.15.9669) |
| GET | `/pmo/allocations` | listPmoAllocations | The dated allocations of one region, or of every region (0.15.9669) |
| POST | `/pmo/allocations` | requestPmoAllocation | Request capacity (0.15.9669) |
| GET | `/pmo/allocations/conflicts` | getPmoAllocationConflicts | The over-allocated weeks of the committed allocations (0.15.9669) |
| GET | `/pmo/allocations/export` | exportPmoAllocations | The allocations as a CSV download (0.15.9669) |
| POST | `/pmo/allocations/initiation-ai-draft` | draftInitiationResourceAi | Governed initiation resource AI draft (INIT-AI) |
| POST | `/pmo/allocations/initiation-assessment` | assessInitiationResource | Initiation Resource/Competence assessment (INIT-05/PMI-07) |
| GET | `/pmo/allocations/qualification-exemptions` | listPmoQualificationExemptions | Approved qualification exemptions (PMI-07) |
| POST | `/pmo/allocations/qualification-exemptions` | createPmoQualificationExemption | Approve a time-boxed qualification exemption (PMI-07) |
| POST | `/pmo/allocations/qualification-exemptions/{id}/revoke` | revokePmoQualificationExemption | Revoke an approved qualification exemption (PMI-07) |
| GET | `/pmo/allocations/qualification-gaps` | getPmoQualificationGaps | Live competence gap report for critical skills (PMI-07) |
| GET | `/pmo/allocations/qualification-waivers` | listPmoQualificationWaivers | Approved qualification waivers (PMI-07) |
| POST | `/pmo/allocations/qualification-waivers` | createPmoQualificationWaiver | Approve a time-boxed qualification waiver (PMI-07) |
| POST | `/pmo/allocations/qualification-waivers/{id}/revoke` | revokePmoQualificationWaiver | Revoke an approved qualification waiver (PMI-07) |
| POST | `/pmo/allocations/reallocation-preview` | previewPmoAllocationReallocation | Preview capacity reallocation ranking (0.15.9669) |
| GET | `/pmo/allocations/reprioritization` | getPmoReprioritization | Dynamic reprioritization settings and decision register (0.15.11621) |
| POST | `/pmo/allocations/reprioritization-decision` | decidePmoReprioritization | Record a human reprioritization decision (reason, audited) (0.15.11621) (step-up) |
| POST | `/pmo/allocations/reprioritization-preview` | previewPmoReprioritization | Preview a signal-driven priority order (never applied) (0.15.11621) |
| POST | `/pmo/allocations/roles` | initiationResourceRoles | Project role matrix and authority verdict (318-320) |
| POST | `/pmo/allocations/simulate` | simulatePmoAllocations | Simulate proposals against the committed allocations (0.15.9669) |
| GET | `/pmo/allocations/skills/{person_id}/{skill}` | getPmoAllocationSkills | The skill match of one person (0.15.9669) |
| GET | `/pmo/allocations/{id}` | getPmoAllocation | One dated allocation (0.15.9669) |
| POST | `/pmo/allocations/{id}/cancel` | cancelPmoAllocation | Cancel a requested allocation (0.15.9669) |
| POST | `/pmo/allocations/{id}/commit` | commitPmoAllocation | Commit a requested allocation (0.15.9669) |
| POST | `/pmo/allocations/{id}/release` | releasePmoAllocation | Release a committed allocation (0.15.9669) |
| POST | `/pmo/allocations/{id}/resolve` | resolvePmoAllocation | Resolve a requested or committed allocation (0.15.9669) |
| GET | `/pmo/approval-areas` | getPmoApprovalAreas | The approval areas, including the PMO areas (0.15.9676). |
| POST | `/pmo/automation/emit` | emitPmoAutomation | Emit a PMO automation event (0.15.9672). |
| GET | `/pmo/automation/flows` | listPmoAutomationFlows | The automation flows (0.15.9672). |
| POST | `/pmo/automation/flows` | registerPmoAutomationFlow | Register an automation flow (0.15.9672). |
| POST | `/pmo/automation/flows/{id}/enable` | enablePmoAutomationFlow | Enable or disable an automation flow (0.15.9672). |
| GET | `/pmo/automation/kinds` | getPmoAutomationKinds | The PMO automation kinds (0.15.9672). |
| GET | `/pmo/benefit-goal-links` | getPmoBenefitGoalLinks | The goal links of one benefit (0.15.9643) |
| POST | `/pmo/benefit-goal-links` | attachPmoBenefitGoal | Link a benefit to a goal with its measurement source (reason, audited) |
| GET | `/pmo/benefit-reviews` | getPmoBenefitReviews | The reviews of one benefit (0.15.9643) |
| POST | `/pmo/benefit-reviews` | savePmoBenefitReview | Record a benefit review (reason, audited) |
| GET | `/pmo/contractor-check` | getPmoContractorCheck | The existence and freshness of one contractor record (0.15.9643) |
| GET | `/pmo/control-tower` | listPmoControlTower | Control tower exceptions with SLA state |
| POST | `/pmo/control-tower` | savePmoControlTowerException | Save a control tower exception |
| POST | `/pmo/control-tower/{id}/{action}` | actPmoControlTowerException | Acknowledge, escalate or resolve an exception |
| GET | `/pmo/demands/dedupe-check` | checkPmoDemandDedupe | Check whether an open demand already exists for a site and title (0.15.9670). |
| POST | `/pmo/demands/project-drain` | drainPmoDemandProjects | Drain the queued demand projects once the project object exists (0.15.9670). |
| POST | `/pmo/demands/{id}/accept` | acceptPmoDemand | Accept a scored demand and create exactly one project for it (0.15.9670). |
| GET | `/pmo/demands/{id}/funding-deciders` | getPmoFundingDeciders | Who may decide the funding of a demand (0.15.9676). |
| GET | `/pmo/demands/{id}/funding-quorum` | getPmoFundingQuorum | The funding quorum check for a demand (0.15.9676). |
| GET | `/pmo/demands/{id}/project` | getPmoDemandProject | The project created for a demand (0.15.9670). |
| GET | `/pmo/gate-decisions/{id}` | getPmoGateDecision | One stage gate decision (0.15.9671). |
| GET | `/pmo/gate-decisions/{id}/deliveries` | getPmoGateDeliveries | The delivery rows of a gate decision (0.15.9671). |
| POST | `/pmo/gate-decisions/{id}/execution-complete` | completePmoGateExecution | Manually confirm a recorded kill or hold; the confirmation applies the live execution state (0.15.9671). |
| POST | `/pmo/gate-decisions/{id}/notify` | notifyPmoGateDecision | Deliver a gate decision through notify_emit (0.15.9671). |
| GET | `/pmo/gate-due` | getPmoGateDue | The gate due dates with their computed state (0.15.9673). |
| POST | `/pmo/gate-due` | savePmoGateDue | Save a gate due date (0.15.9673). |
| POST | `/pmo/governance/appraise` | appraisePmoCashflows | Appraise cashflows |
| GET | `/pmo/governance/business-cases` | listPmoBusinessCases | Business cases with ROI/NPV/IRR appraisal |
| POST | `/pmo/governance/business-cases` | savePmoBusinessCase | Save a business case |
| GET | `/pmo/governance/decisions` | listPmoDecisions | Decision register, analytics and evidence pack |
| POST | `/pmo/governance/decisions` | savePmoDecision | Save a decision |
| GET | `/pmo/governance/gate-assurance` | listPmoGateAssurance | Gate assurance register and coverage |
| POST | `/pmo/governance/gate-assurance` | savePmoGateAssurance | Save gate assurance |
| GET | `/pmo/governance/goals-alignment` | getPmoGoalsAlignment | Goals alignment with investment, funding and benefits |
| GET | `/pmo/governance/readiness` | listPmoReadiness | Readiness gate assessments |
| POST | `/pmo/governance/readiness` | savePmoReadiness | Save a readiness assessment |
| GET | `/pmo/governance/reprioritization` | listPmoReprioritization | Reprioritization proposals |
| POST | `/pmo/governance/reprioritization` | proposePmoReprioritization | Propose reprioritization |
| POST | `/pmo/governance/reprioritization/{id}/decide` | decidePmoGovernanceReprioritization | Human decision on a reprioritization proposal |
| GET | `/pmo/governance/route` | getPmoGovernanceRoute | The approval route for a governance type and area (0.15.9674). |
| GET | `/pmo/governance/types` | getPmoGovernanceTypes | The four governance types (0.15.9674). |
| GET | `/pmo/governance/workforce` | getPmoGovernanceWorkforce | Workforce gaps and scenarios |
| POST | `/pmo/governance/workforce` | savePmoWorkforce | Save workforce plan rows |
| GET | `/pmo/initiation-resource-drafts` | listInitiationResourceDrafts | List saved initiation resource AI drafts (12222) |
| POST | `/pmo/initiation-resource-drafts` | createInitiationResourceDraft | Save a governed initiation resource AI draft (INIT-AI, 12222) |
| GET | `/pmo/initiation-resource-drafts/{id}` | getInitiationResourceDraft | One saved initiation resource AI draft (12222) |
| POST | `/pmo/initiation-resource-drafts/{id}/transition` | transitionInitiationResourceDraft | Review, approve, reject or undo an initiation resource AI draft (12222) |
| GET | `/pmo/intake-capacity` | getPmoIntakeCapacity | The intake capacity for a site before a new demand (0.15.9670). |
| GET | `/pmo/maturity` | getPmoMaturity | The maturity measurement (0.15.9674). |
| POST | `/pmo/maturity/assess` | assessPmoMaturity | Record a maturity assessment (0.15.9674). |
| GET | `/pmo/member-projects` | getPmoMemberProjects | Exactly the projects the caller's memberships admit (0.15.9643) |
| POST | `/pmo/metrics/compute` | computePmoMetrics | Compute the shared metrics for a scope and a ref_date (0.15.9643) |
| GET | `/pmo/metrics/definitions` | getPmoMetricDefinitions | The shared metrics dictionary (0.15.9643) |
| GET | `/pmo/metrics/{key}/value` | getPmoMetricValue | One stored metric value with its ref_date and computation time (0.15.9643) |
| GET | `/pmo/path/metrics` | getPmoPathMetrics | The live PMO path metrics (0.15.9677). |
| POST | `/pmo/plc-creation/gate-decisions` | postPlcCreationGateDecisions | Save a gate decision on the existing door and emit its event to the one automation intake in the same transaction through the transactional outbox (occurrence gate-decision:<id>) |
| POST | `/pmo/plc-creation/gate-decisions/{id}/redeliver` | postPlcCreationGateDecisionsRedeliverById | Redeliver one saved gate decision event under the same canonical occurrence (duplicate fires nothing twice; the decision is preserved) |
| POST | `/pmo/plc-creation/initiation/ai-drafts/{id}/apply` | postPlcCreationInitiationAiDraftsApplyById | Human Review/Approve by a different human always (no Admin maker exception), reject or undo an AI Draft; partial application is built server-side from draft paths only |
| GET | `/pmo/plc-creation/initiation/dashboard` | getPlcCreationInitiationDashboard | PMO initiation dashboard (packages, steering formed, meetings and decisions due) |
| GET | `/pmo/plc-creation/initiation/packages` | getPlcCreationInitiationPackages | List scoped initiation packages |
| POST | `/pmo/plc-creation/initiation/packages` | postPlcCreationInitiationPackages | Save one initiation card/package with actual-User assignments and committee formation |
| GET | `/pmo/plc-creation/initiation/packages/{id}` | getPlcCreationInitiationPackagesById | One initiation package with assignments, committee, meetings, live votes, decisions, AI drafts and live exception escalation records (real actor and server-recorded time) |
| POST | `/pmo/plc-creation/initiation/packages/{id}/activate` | postPlcCreationInitiationPackagesActivateById | Activate an approved-inactive package separately (Sponsor or PMO; no Admin bypass) |
| POST | `/pmo/plc-creation/initiation/packages/{id}/ai-drafts` | postPlcCreationInitiationPackagesAiDraftsById | Save an AI/Ask Draft with source, confidence and Diff (Draft only) |
| POST | `/pmo/plc-creation/initiation/packages/{id}/decide` | postPlcCreationInitiationPackagesDecideById | Initiation package decision with explicit authority (Steering Committee decision binding a mandatory named active quorum policy or stored active default evaluated live on the quorum engine when policy forms a committee; named Executive/primary Sponsor decision when policy forms none; returned is return for rework, not a committee decision), with live evidence/Business Case/Charter record links and owned follow-ups; approval is separate from activation |
| POST | `/pmo/plc-creation/initiation/packages/{id}/dissolve` | postPlcCreationInitiationPackagesDissolveById | Dissolve the Steering Committee at closure; history is retained |
| POST | `/pmo/plc-creation/initiation/packages/{id}/exception-escalate` | postPlcCreationInitiationPackagesExceptionEscalateById | Record a tolerance exception escalation before commitment with server-derived actor and time (numbers and reason only in the body; limit matched to package/policy tolerance, forecast matched to a live owner record) |
| POST | `/pmo/plc-creation/initiation/packages/{id}/steering-decide` | postPlcCreationInitiationPackagesSteeringDecideById | Record a steering committee decision by kind from live votes with a pinned decision pack, live gate decision for stage_gate, a required named active or stored active-default quorum policy whose live evaluation is the sole quorum/majority/veto verdict (neither is refused, no snapshot fallback, local count preview only), live evidence/Business Case/Charter records, owned follow-ups and tolerance pack for exception read verbatim from a prior escalation record |
| POST | `/pmo/plc-creation/initiation/packages/{id}/steering-meetings` | postPlcCreationInitiationPackagesSteeringMeetingsById | Schedule or record a steering meeting with agenda, per-seat attendance (member or named deputy only, never bulk-present) and minutes (minutes are not a decision) |
| POST | `/pmo/plc-creation/initiation/packages/{id}/steering-vote` | postPlcCreationInitiationPackagesSteeringVoteById | Cast my own live steering vote (or as named deputy inside a limited delegation), registered under the named or stored-default quorum policy and evaluated live on the quorum engine (local count is preview only) |
| POST | `/pmo/plc-creation/initiation/packages/{id}/submit` | postPlcCreationInitiationPackagesSubmitById | Freeze and submit the initiation package (mandatory deficiencies block; silence is not approval) |
| POST | `/pmo/plc-creation/initiation/tick` | postPlcCreationInitiationTick | Escalate overdue initiation decisions, due meetings and overdue minutes by stored-policy thresholds and schedule cadence next meetings (never auto-approve; background pass runs in the signed job transaction) |
| GET | `/pmo/plc-creation/initiation/users` | getPlcCreationInitiationUsers | Actual active Users for initiation assignments and committee seats |
| GET | `/pmo/plc-creation/records` | getPlcCreationRecords | List scoped plc22 records for an item (drafts, initiation card, steering committee) |
| POST | `/pmo/plc-creation/records` | postPlcCreationRecords | Create a scoped plc22 record with links |
| POST | `/pmo/plc-creation/records/{id}/transition` | postPlcCreationRecordsTransitionById | Transition a plc22 record with reason |
| POST | `/pmo/plc-creation/relations/link` | postPlcCreationRelationsLink | Link a PLC stage, WBS package or milestone record to its project through the one relations registry (cross-project and unauthorised refused, evidence version pinned, changed version re-opens review) |
| POST | `/pmo/plc-creation/run` | postPlcCreationRun | Run one typed plc22 / project-initiation operation (draft-open, initiation-card, generated Brief/Charter/PID, steering committee/decision on existing gate-quorum, role matrix, AI draft proposal, initiation context) |
| GET | `/pmo/plc-creation/settings` | getPlcCreationSettings | Resolve stored hierarchical plc22.creation settings (incl. initiation; user layer never carries governance policy, lower layers tighten only) |
| PUT | `/pmo/plc-creation/settings` | putPlcCreationSettings | Save a plc22.creation settings layer with reason (initiation governance policy needs admin.settings.edit, cannot be saved in role/user layers, partial documents deep-complete on read/merge and malformed nested values are refused) |
| GET | `/pmo/plc-creation/settings/export` | getPlcCreationSettingsExport | Export plc22.creation settings |
| POST | `/pmo/plc-creation/settings/rollback` | postPlcCreationSettingsRollback | Roll back a plc22.creation settings layer |
| GET | `/pmo/plc-creation/surface` | getPlcCreationSurface | PLC creation22 + project initiation surface (one form from projects list or PMO) |
| POST | `/pmo/plc-creation/tick` | postPlcCreationTick | Run the plc22 background trigger tick |
| GET | `/pmo/plc-foundation/records` | getPlcFoundationRecords | List scoped plc28 records for an item |
| POST | `/pmo/plc-foundation/records` | postPlcFoundationRecords | Create a scoped plc28 record with links |
| POST | `/pmo/plc-foundation/records/{id}/transition` | postPlcFoundationRecordsTransitionById | Transition a plc28 record with reason |
| POST | `/pmo/plc-foundation/run` | postPlcFoundationRun | Run one typed plc28 operation |
| GET | `/pmo/plc-foundation/settings` | getPlcFoundationSettings | Resolve stored hierarchical plc28 settings |
| PUT | `/pmo/plc-foundation/settings` | putPlcFoundationSettings | Save a plc28 settings layer with reason |
| GET | `/pmo/plc-foundation/settings/export` | getPlcFoundationSettingsExport | Export plc28 settings |
| POST | `/pmo/plc-foundation/settings/rollback` | postPlcFoundationSettingsRollback | Roll back a plc28 settings layer |
| GET | `/pmo/plc-foundation/surface` | getPlcFoundationSurface | PLC foundation28 surface (PLC-001..PLC-028) |
| POST | `/pmo/plc-foundation/tick` | postPlcFoundationTick | Run the plc28 background trigger tick |
| GET | `/pmo/plc-surfaces/records` | listPlcSurfaces15Records | List scoped plc-surfaces15 records for one item (PLC-126..PLC-140). |
| POST | `/pmo/plc-surfaces/records` | createPlcSurfaces15Record | Create or update a scoped plc-surfaces15 record (idempotent by key). |
| POST | `/pmo/plc-surfaces/records/{id}/transition` | transitionPlcSurfaces15Record | Transition a scoped plc-surfaces15 record with a reason (audited). |
| POST | `/pmo/plc-surfaces/run` | runPlcSurfaces15 | Run one typed plc-surfaces15 operation (PLC-126..PLC-140) and persist its scoped record. |
| GET | `/pmo/plc-surfaces/settings` | getPlcSurfaces15Settings | Resolved and effective plc-surfaces15 settings (PLC-126..PLC-140). |
| PUT | `/pmo/plc-surfaces/settings` | savePlcSurfaces15Settings | Save a plc-surfaces15 settings layer with a reason (audited). |
| GET | `/pmo/plc-surfaces/settings/export` | exportPlcSurfaces15Settings | Export plc-surfaces15 settings. |
| POST | `/pmo/plc-surfaces/settings/rollback` | rollbackPlcSurfaces15Settings | Roll back a plc-surfaces15 settings layer to a stored version (audited). |
| GET | `/pmo/plc-surfaces/surface` | getPlcSurfaces15Surface | PLC surfaces15 persisted surface (PLC-126..PLC-140, carrier |
| POST | `/pmo/plc-surfaces/tick` | tickPlcSurfaces15 | Run the plc-surfaces15 background trigger tick (outbox dispatch and escalation). |
| GET | `/pmo/plc/automation` | getPlcAutomation | The numbered PLC trigger/automation reference (PLC-079..PLC-105, carrier |
| POST | `/pmo/plc/automation/event/preview` | previewPlcAutomationEvent | Preview the one confirmed PLC transition event (PLC-079/080/082/083/086/101, carrier |
| POST | `/pmo/plc/automation/plan` | planPlcAutomation | Plan PLC full automation (PLC-092..PLC-100, PLC-102..PLC-105, carrier |
| POST | `/pmo/plc/automation/trigger/plan` | planPlcAutomationTrigger | Plan a PLC trigger (PLC-081/084/085/087..PLC-091, carrier |
| POST | `/pmo/plc/project-copy/preview` | previewPlcProjectCopy | Preview the PLC project copy, diff and submit freeze (PLC-010..PLC-016, carrier |
| GET | `/pmo/plc/relations` | getPlcRelations | The numbered PLC relations reference (PLC-074..PLC-078, carrier |
| POST | `/pmo/plc/relations/plan` | planPlcRelations | Plan a PLC relation decision (PLC-074..PLC-078, carrier |
| GET | `/pmo/plc/template` | getPlcTemplate | The numbered PLC template reference (PLC-001..PLC-008, carrier |
| POST | `/pmo/plc/template/preview` | previewPlcTemplate | Preview the PLC template before selection (PLC-009, carrier |
| GET | `/pmo/plc/trace` | getPlcTrace | The requirement trace, charter and handover reference (topics 1/3/4/5/6/10, carrier |
| POST | `/pmo/plc/trace/plan` | planPlcTrace | Plan a requirement trace, version change, generated charter or handover/closure decision (carrier |
| GET | `/pmo/plc32/records` | listPlc32Records | List scoped plc32 records for one item. |
| POST | `/pmo/plc32/records` | createPlc32Record | Create or update a scoped plc32 record (idempotent by key). |
| POST | `/pmo/plc32/records/{id}/transition` | transitionPlc32Record | Transition a scoped plc32 record with a reason (audited). |
| POST | `/pmo/plc32/run` | runPlc32 | Run one typed plc32 operation (PLC-074..PLC-105) and persist its scoped record. |
| GET | `/pmo/plc32/settings` | getPlc32Settings | Resolved and effective plc32 settings (PLC-074..PLC-105). |
| PUT | `/pmo/plc32/settings` | savePlc32Settings | Save a plc32 settings layer with a reason (audited). |
| GET | `/pmo/plc32/settings/export` | exportPlc32Settings | Export plc32 settings. |
| POST | `/pmo/plc32/settings/rollback` | rollbackPlc32Settings | Roll back a plc32 settings layer to a stored version (audited). |
| GET | `/pmo/plc32/surface` | getPlc32Surface | PLC relations, triggers and full automation persisted surface (PLC-074..PLC-105, carrier |
| POST | `/pmo/plc32/tick` | tickPlc32 | Run the plc32 background trigger tick (outbox dispatch and escalation). |
| GET | `/pmo/pmo14/records` | listPmo14Records | List scoped pmo14 records for an item |
| POST | `/pmo/pmo14/records` | createPmo14Record | Create a scoped pmo14 record with links |
| POST | `/pmo/pmo14/records/{id}/transition` | transitionPmo14Record | Transition a pmo14 record with reason |
| POST | `/pmo/pmo14/run` | runPmo14Operation | Run one typed pmo14 operation |
| GET | `/pmo/pmo14/settings` | getPmo14Settings | Resolve stored hierarchical pmo14 settings |
| PUT | `/pmo/pmo14/settings` | savePmo14Settings | Save a pmo14 settings layer with reason |
| GET | `/pmo/pmo14/settings/export` | exportPmo14Settings | Export pmo14 settings |
| POST | `/pmo/pmo14/settings/rollback` | rollbackPmo14Settings | Roll back a pmo14 settings layer |
| GET | `/pmo/pmo14/surface` | getPmo14Surface | PMO14 surface with stored settings, scope, grants and typed operations |
| POST | `/pmo/pmo14/tick` | tickPmo14 | Run the pmo14 background trigger tick |
| GET | `/pmo/portfolio-reviews` | getPmoPortfolioReviews | The whole-portfolio scheduled reviews and their decision log (0.15.9673). |
| POST | `/pmo/portfolio-reviews/{id}/decide` | decidePmoPortfolioReview | Close a portfolio review with a recorded decision (0.15.9673). |
| GET | `/pmo/portfolios` | getPmoPortfolios | The portfolios the caller belongs to (0.15.9643) |
| POST | `/pmo/portfolios` | createPmoPortfolio | Create a portfolio (reason, audited) |
| GET | `/pmo/portfolios/{id}/board` | getPmoPortfolioBoard | The named members of a portfolio board (0.15.9674). |
| POST | `/pmo/portfolios/{id}/board` | savePmoPortfolioBoard | Save a portfolio board seat (0.15.9674). |
| POST | `/pmo/portfolios/{id}/board/remove` | removePmoBoardMember | Remove a portfolio board seat (0.15.9674). |
| GET | `/pmo/portfolios/{portfolio_id}` | getPmoPortfolio | One portfolio with its projects (0.15.9643) |
| PUT | `/pmo/portfolios/{portfolio_id}` | updatePmoPortfolio | Save a portfolio (reason, If-Match, audited, versioned) |
| GET | `/pmo/portfolios/{portfolio_id}/members` | getPmoPortfolioMembers | The members of one portfolio (0.15.9643) |
| POST | `/pmo/portfolios/{portfolio_id}/members` | savePmoPortfolioMember | Add or change a portfolio member (reason, audited) |
| POST | `/pmo/portfolios/{portfolio_id}/members/remove` | removePmoPortfolioMember | Remove a portfolio member (reason, audited) |
| GET | `/pmo/portfolios/{portfolio_id}/projects` | getPmoPortfolioProjects | The projects of one portfolio (0.15.9643) |
| GET | `/pmo/portfolios/{portfolio_id}/rollup` | getPmoPortfolioRollup | The rollup of one portfolio for a reference date (0.15.9643) |
| GET | `/pmo/portfolios/{portfolio_id}/sites` | getPmoPortfolioSites | The sites of one portfolio, through its projects (0.15.9643) |
| GET | `/pmo/projects` | getPmoProjects | The projects the caller may see (0.15.9643) |
| POST | `/pmo/projects` | createPmoProject | Create a project (reason, audited) |
| GET | `/pmo/projects/{project_id}` | getPmoProject | One project with its sites (0.15.9643) |
| PUT | `/pmo/projects/{project_id}` | updatePmoProject | Save a project (reason, If-Match, audited, versioned) |
| POST | `/pmo/projects/{project_id}/sites` | assignPmoProjectSite | Assign a site to a project (reason, audited) |
| POST | `/pmo/projects/{project_id}/sites/remove` | unassignPmoProjectSite | Unassign a site from its project (reason, audited) |
| GET | `/pmo/projects/{project_id}/strategic-fit` | getPmoStrategicFit | The strategic fit of one project (0.15.9643) |
| POST | `/pmo/projects/{project_id}/terminate` | terminatePmoProject | Terminate a project through the termination pipeline (reason, audited) |
| POST | `/pmo/rebalance-runs` | createPmoRebalanceRun | Record a rebalance decision (reason, audited) |
| GET | `/pmo/rebalance-runs/{run_id}` | getPmoRebalanceRun | One rebalance run with its items (0.15.9643) |
| GET | `/pmo/reconciliation` | getPmoReconciliation | The live reconciliation check (0.15.9643) |
| GET | `/pmo/reconciliation-runs` | listPmoReconciliationRuns | The scheduled reconciliation runs (0.15.9673). |
| GET | `/pmo/regions` | getPmoRegions | The regions with their site counts (0.15.9643) |
| GET | `/pmo/regions/{region_id}/sites` | getPmoRegionSites | The sites of one region, with their project (0.15.9643) |
| POST | `/pmo/risks/plc/ai-proposal` | plcAiProposal | PLC AI/Ask draft proposal |
| POST | `/pmo/risks/plc/close` | closePmoRiskPlcLink | Close a realised PLC risk issue by verification (risks edit, reason, audited) |
| POST | `/pmo/risks/plc/close-preview` | plcClosePreview | PLC issue closure-by-verification preview |
| POST | `/pmo/risks/plc/exceptions` | savePmoRiskPlcException | Save a PLC gate exception (risks edit, reason, audited) |
| POST | `/pmo/risks/plc/gate-assessment` | plcGateAssessment | PLC gate risk assessment preview |
| POST | `/pmo/risks/plc/initiation-ai-draft` | draftInitiationRiskAi | Governed initiation risk AI draft (INIT-AI) |
| GET | `/pmo/risks/plc/initiation-ai-drafts` | listInitiationRiskDrafts | List saved initiation risk AI drafts (12221) |
| POST | `/pmo/risks/plc/initiation-ai-drafts` | createInitiationRiskDraft | Save a governed initiation risk AI draft (INIT-AI, 12221) |
| GET | `/pmo/risks/plc/initiation-ai-drafts/{id}` | getInitiationRiskDraft | One saved initiation risk AI draft (12221) |
| POST | `/pmo/risks/plc/initiation-ai-drafts/{id}/transition` | transitionInitiationRiskDraft | Review, approve, reject or undo an initiation risk AI draft (12221) |
| POST | `/pmo/risks/plc/initiation-assessment` | assessInitiationRisk | Initiation Risk/Issue/RAID assessment (INIT-04) |
| GET | `/pmo/risks/plc/links` | listPmoRiskPlcLinks | Stored PLC risk links and current gate exceptions (9924) |
| POST | `/pmo/risks/plc/links` | savePmoRiskPlcLink | Save a PLC risk link (risks edit, reason, audited) |
| POST | `/pmo/risks/plc/realise` | realisePmoRiskPlcLink | Realise a PLC risk into its issue (risks edit, reason, audited) |
| POST | `/pmo/risks/plc/realise-preview` | plcRealisePreview | PLC realised-risk issue preview |
| POST | `/pmo/risks/plc/register-bind` | bindPmoRiskPlcLinkToRegister | Bind a PLC risk link to its Risks register record (risks edit, reason, audited) |
| POST | `/pmo/risks/plc/roles` | initiationRiskRoles | Project role matrix and authority verdict (318-320) |
| GET | `/pmo/risks/plc/settings` | getPmoRiskPlcSettings | Stored PLC risk door settings, including initiation (9924) |
| PUT | `/pmo/risks/plc/settings` | savePmoRiskPlcSettings | Save PLC risk door settings, including initiation (admin.settings, reason, audited) |
| GET | `/pmo/risks/predictive` | getPmoPredictive | Predictive early warning and explainable health |
| GET | `/pmo/rollout-plans` | listRolloutPlans | List rollout plan versions |
| POST | `/pmo/rollout-plans/ai-draft` | aiDraftRolloutPlan | Stage an AI/Ask rollout draft |
| POST | `/pmo/rollout-plans/import` | importRolloutPlan | Import a network-planning document |
| GET | `/pmo/rollout-plans/metrics` | rolloutPlanMetrics | Rollout plan metrics |
| GET | `/pmo/rollout-plans/{id}` | getRolloutPlan | One rollout plan with lines and events |
| POST | `/pmo/rollout-plans/{id}/apply` | applyRolloutPlan | Apply an approved rollout plan |
| POST | `/pmo/rollout-plans/{id}/decide` | decideRolloutPlan | Approve or reject a previewed rollout plan |
| POST | `/pmo/rollout-plans/{id}/preview` | previewRolloutPlan | Preview the rollout Diff |
| GET | `/pmo/settlements` | listPmoSettlements | The settlements linked to allocations (0.15.9673). |
| POST | `/pmo/settlements/{id}/settle` | settlePmoSettlement | Settle a pending settlement (0.15.9673). |
| POST | `/pmo/stage-gates/assurance/assess` | assessStageGateAssurance | Assess gate assurance, the decision register and evidence-pack completeness (11620) |
| GET | `/pmo/stage-gates/decision-rights` | getStageGateDecisionRights | Who may decide a gate under the live PMO type (0.15.9795) |
| GET | `/pmo/stage-gates/decisions` | listStageGateDecisions | List the gate decisions of a project or a site (0.15.9795) |
| POST | `/pmo/stage-gates/decisions` | saveStageGateDecision | Record a documented gate decision (0.15.9795) |
| POST | `/pmo/stage-gates/definitions` | saveStageGateDefinition | Save a stage gate definition (0.15.9795) |
| GET | `/pmo/stage-gates/maturity` | getStageGateMaturity | The maturity of a project or a site against the target (0.15.9795) |
| POST | `/pmo/stage-gates/maturity/assessments` | assessStageGateMaturity | Assess the maturity of a project or a site (0.15.9795) |
| GET | `/pmo/stage-gates/settings` | getStageGateSettings | Stage gates settings — PMO type, maturity target, gates, ladder (0.15.9795) |
| PUT | `/pmo/stage-gates/settings/maturity` | setStageGateMaturity | Set the maturity target level (reason, step-up, If-Match, audited) (0.15.9795) |
| GET | `/pmo/stage-gates/state` | getStageGateState | The gate state of a project or a site (0.15.9795) |
| GET | `/pmo/strategies` | getPmoStrategies | The strategies (0.15.9643) |
| POST | `/pmo/strategies` | createPmoStrategy | Create a strategy (reason, audited) |
| GET | `/pmo/strategies/{strategy_id}` | getPmoStrategy | One strategy (0.15.9643) |
| PUT | `/pmo/strategies/{strategy_id}` | updatePmoStrategy | Save a strategy (reason, If-Match, audited, versioned) |
| GET | `/pmo/strategies/{strategy_id}/goals` | getPmoStrategyGoals | The goals linked to one strategy (0.15.9643) |
| POST | `/pmo/strategies/{strategy_id}/goals` | linkPmoStrategyGoal | Link a goal to a strategy (reason, audited) |
| POST | `/pmo/strategies/{strategy_id}/goals/remove` | unlinkPmoStrategyGoal | Unlink a goal from a strategy (reason, audited) |
| GET | `/pmo/terminations/{termination_id}` | getPmoTermination | One termination pipeline with its steps (0.15.9643) |
| POST | `/pmo/terminations/{termination_id}/rerun` | rerunPmoTermination | Re-run a termination pipeline (reason, audited) |
| GET | `/pmo/ticks` | getPmoTicks | The PMO ticks, including the whole-portfolio review cycle (0.15.9673). |
| POST | `/pmo/ticks/run-all` | runAllPmoTicks | Run all enabled PMO ticks (0.15.9673). |
| POST | `/pmo/ticks/{code}/enable` | enablePmoTick | Enable or disable one PMO tick (0.15.9673). |
| POST | `/pmo/ticks/{code}/run` | runPmoTick | Run one PMO tick (0.15.9673). |
| GET | `/pmo/wbs21/records` | pmoWbs21Records | List scoped wbs21 records for an item |
| POST | `/pmo/wbs21/records` | pmoWbs21CreateRecord | Create a scoped wbs21 record with links |
| POST | `/pmo/wbs21/records/{id}/transition` | pmoWbs21RecordTransition | Transition a wbs21 record with reason |
| POST | `/pmo/wbs21/run` | pmoWbs21Run | Run one typed wbs21 operation |
| GET | `/pmo/wbs21/settings` | pmoWbs21Settings | Resolve stored hierarchical wbs21 settings |
| PUT | `/pmo/wbs21/settings` | pmoWbs21SaveSettings | Save a wbs21 settings layer with reason |
| GET | `/pmo/wbs21/settings/export` | pmoWbs21SettingsExport | Export wbs21 settings |
| POST | `/pmo/wbs21/settings/rollback` | pmoWbs21SettingsRollback | Roll back a wbs21 settings layer |
| GET | `/pmo/wbs21/surface` | pmoWbs21Surface | WBS21 surface (PLC-029..040, APPROVED38-26..32, AI-09.02, AI-09.04) |
| POST | `/pmo/wbs21/tick` | pmoWbs21Tick | Run the wbs21 background trigger tick |
| GET | `/pmo/workforce` | getPmoWorkforce | Workforce planning state (0.15.11621) |
| POST | `/pmo/workforce/plan` | upsertPmoWorkforcePlan | Write one workforce plan row (reason, step-up, audited) (0.15.11621) (step-up) |
| POST | `/pmo/workforce/plan/{id}/delete` | deletePmoWorkforcePlan | Delete one workforce plan row (reason, step-up, audited) (0.15.11621) (step-up) |
| GET | `/reports/board-packs` | listBoardPacks | Governance board packs and schedule |
| POST | `/reports/board-packs` | renderBoardPack | Render a governance board pack |
| GET | `/settings/board-pack` | getBoardPackSettings | Board pack settings (11722) |
| PUT | `/settings/board-pack` | setBoardPackSettings | Save board pack settings |
| GET | `/settings/pmo-governance` | getPmoGovernanceSettings | PMO governance settings (11720) |
| PUT | `/settings/pmo-governance` | setPmoGovernanceSettings | Save PMO governance settings |
| GET | `/settings/pmo-predictive` | getPmoPredictiveSettings | Predictive and control tower settings (11721) |
| PUT | `/settings/pmo-predictive` | setPmoPredictiveSettings | Save predictive settings |
| GET | `/settings/pmo-reprioritization` | getPmoReprioritizationSettings | Dynamic reprioritization settings (0.15.11621) |
| PUT | `/settings/pmo-reprioritization` | setPmoReprioritizationSettings | Save dynamic reprioritization settings (reason, step-up, If-Match, audited) (0.15.11621) (step-up) |
| GET | `/settings/rollout-plan` | getRolloutPlanSettings | Rollout plan settings |
| PUT | `/settings/rollout-plan` | saveRolloutPlanSettings | Save rollout plan settings |
| POST | `/settings/rollout-plan/overrides` | saveRolloutPlanOverride | Save a scoped rollout settings override |

## pmo-baseline

| Method | Path | Operation | Summary |
|---|---|---|---|
| GET | `/pmo-baseline/pmi-uncertainty/settings` | getPmiUncertaintySettings | PMI uncertainty simulation settings (0.15.12113) |
| POST | `/pmo-baseline/pmi-uncertainty/settings` | savePmiUncertaintySettings | Save PMI uncertainty simulation settings (0.15.12113) |
| POST | `/pmo-baseline/pmi-uncertainty/simulate` | simulatePmiUncertainty | Dry PMI uncertainty simulation (0.15.12113) |

## pmo-risk

| Method | Path | Operation | Summary |
|---|---|---|---|
| PATCH | `/pmo/risk-responses/{response_id}` | updatePmoRiskResponse | Update one response (If-Match via row_version in the body) |
| GET | `/pmo/risks/aggregation` | getPmoRiskAggregation | Portfolio roll-up of the Risks register |
| POST | `/pmo/risks/exposure-snapshots` | capturePmoRiskExposureSnapshot | Freeze today's exposure as one snapshot row |
| GET | `/pmo/risks/exposure-trend` | getPmoRiskExposureTrend | Weekly exposure trend from snapshots plus the live reading |
| GET | `/pmo/risks/settings` | getPmoRiskSettings | Effective pmo.risk settings plus the PMO type |
| PUT | `/pmo/risks/settings` | savePmoRiskSettings | Save the pmo.risk settings (admin.settings, reason, audited) |
| GET | `/pmo/risks/{risk_id}/responses` | listPmoRiskResponses | Responses of one risk, newest first |
| POST | `/pmo/risks/{risk_id}/responses` | createPmoRiskResponse | Create one response to a risk |

## portfolios

| Method | Path | Operation | Summary |
|---|---|---|---|
| GET | `/portfolios` | listPortfolios | The portfolios (FT-02, 0.15.4253) |
| POST | `/portfolios` | createPortfolio | Create a portfolio (FT-02, 0.15.4253) |
| GET | `/portfolios/{portfolio_id}` | getPortfolioGrid | The roll-up grid of a portfolio (FT-02, 0.15.4253) |
| PATCH | `/portfolios/{portfolio_id}` | updatePortfolio | Rename a portfolio or change its owner (FT-02, 0.15.4253) |
| DELETE | `/portfolios/{portfolio_id}` | deletePortfolio | Delete a portfolio (FT-02, 0.15.4253) |
| POST | `/portfolios/{portfolio_id}/sites` | addPortfolioSite | Add a site to a portfolio (FT-02, 0.15.4253) |
| PATCH | `/portfolios/{portfolio_id}/sites/{site_id}` | setPortfolioSite | Change a member site's priority or owner in a portfolio (FT-02, 0.15.4253) |
| DELETE | `/portfolios/{portfolio_id}/sites/{site_id}` | removePortfolioSite | Remove a site from a portfolio (FT-02, 0.15.4253) |
| POST | `/portfolios/{portfolio_id}/status-updates` | postPortfolioStatusUpdate | Post a portfolio-level status update (FT-02, 0.15.4253) |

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

## projects

| Method | Path | Operation | Summary |
|---|---|---|---|
| GET | `/projects` | listProjects | Projects the caller belongs to, for the post-login picker and the switcher |
| PUT | `/projects/default` | setDefaultProject | Make a project the caller belongs to their default |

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
| GET | `/record-links` | listRecordLinks | Both directions of the links of one record (0.15.922) |
| GET | `/recycle-bin` | getRecycleBin | Voided register records that can still be restored (System Admin) |
| GET | `/recycle-bin/documents` | listRecycleBinDocuments | The withdrawn document files inside the retention window (0.15.1451) |
| POST | `/recycle-bin/documents/{id}/restore` | restoreDocumentFile | Restore a withdrawn document file (System Admin) (0.15.1454) (step-up) |
| PUT | `/recycle-bin/retention` | setRecycleBinRetention | Set the retention of the recycle bin (System Admin) |
| GET | `/recycle-bin/sites` | listRecycleBinSites | The sites hidden by a merge inside the retention window, read only (0.15.1454) |
| POST | `/recycle-bin/{id}/restore` | restoreRegisterRecord | Restore a voided register record to a draft (System Admin) |
| GET | `/registers` | listRegisters | Register catalogue (13 registers and Dismantle) with fields the caller may see |
| GET | `/registers/car_dispatcher/order-options` | listCarDispatcherOrderOptions | The approved, active Procurement orders a warehouse receipt may name (0.15.90) |
| POST | `/registers/car_dispatcher/records/{record_id}/extend` | extendCarBooking | Extend a reserved booking with a child booking (Q501) (step-up) |
| GET | `/registers/change_control/order-options` | listChangeControlOrderOptions | The approved, active Procurement orders a Change Control record may name (0.15.225) |
| GET | `/registers/contractor-companies` | listContractorCompanies | Companies a Procurement, grid-power or optical-fiber record can name as its Contractor |
| POST | `/registers/corrective_work_orders/records/{id}/ai-draft` | workOrderAiDraft | Field work order AI/Ask draft (ISDP-02/03) |
| GET | `/registers/corrective_work_orders/summary` | workOrderSummary | Field work order summary (ISDP-02/03) |
| GET | `/registers/dismantle/order-options` | listDismantleOrderOptions | The approved, active Procurement orders a Dismantle part may take its contractor from (Q114) |
| GET | `/registers/dismantle/rn-options` | listDismantleRnOptions | The received Warehouse RNs that can close a Dismantle part (0.15.110) |
| GET | `/registers/financial_advances/advance-options` | listAdvanceOptions | The advances an expense or settlement may name (0.15.330) |
| GET | `/registers/financial_advances/order-options` | listFinancialAdvanceOrderOptions | The approved, active Procurement orders a warehouse receipt may name (0.15.90) |
| POST | `/registers/financial_advances/records/{record_id}/top-up` | topUpAdvance | Top up or extend a disbursed advance with a child advance (Q501) (step-up) |
| POST | `/registers/hlc/legacy-migration` | migrateLegacyHlcRequests | Move the legacy optical-fiber requests into Procurement drafts (Q139, one-time) |
| PUT | `/registers/hlc/records/{record_id}/purchase-requests` | setHlcPurchaseRequests | Name the optical-fiber purchase requests an optical-fiber record covers (Q150) |
| GET | `/registers/invoices/order-options` | listInvoiceOrderOptions | The approved, active Procurement orders an invoice may name (0.15.330) |
| GET | `/registers/invoices/supplier-options` | listInvoiceSupplierOptions | The companies an invoice may name as its supplier (0.15.330) |
| GET | `/registers/issues/order-options` | listIssueOrderOptions | The approved, active Procurement orders a Issue log record may name (0.15.95) |
| GET | `/registers/issues/risk-options` | listIssueRiskOptions | The risks an Issue may name as realised (0.15.112) |
| GET | `/registers/links/health` | getRegisterLinkHealth | Health of the declared links, with example records to fix (0.15.8019) |
| GET | `/registers/links/orphans` | listRegisterLinkOrphans | Orphan counts of the declared links (0.15.512) |
| POST | `/registers/meetings/records/{record_id}/carry-actions` | carryMeetingActions | Copy the open actions of the previous meeting into this one (0.15.6021) |
| GET | `/registers/meetings/records/{record_id}/carry-state` | getMeetingCarryState | What carrying open actions would do for this meeting (0.15.6021) |
| GET | `/registers/procurement/records/{record_id}/readiness` | getAssignmentReadiness | The readiness of a Procurement assignment (Ready to mobilize) |
| GET | `/registers/procurement/{entity_id}/receipts` | listProcurementOrderReceipts | The warehouse receipts against a Procurement order (0.15.91) |
| POST | `/registers/quality/initiation-ai-draft` | draftInitiationQualityAi | Governed initiation quality AI draft (INIT-AI) |
| GET | `/registers/quality/initiation-ai-drafts` | listInitiationQualityDrafts | List saved initiation quality AI drafts (12223) |
| POST | `/registers/quality/initiation-ai-drafts` | createInitiationQualityDraft | Save a governed initiation quality AI draft (INIT-AI, 12223) |
| GET | `/registers/quality/initiation-ai-drafts/{id}` | getInitiationQualityDraft | One saved initiation quality AI draft (12223) |
| POST | `/registers/quality/initiation-ai-drafts/{id}/transition` | transitionInitiationQualityDraft | Review, approve, reject or undo an initiation quality AI draft (12223) |
| POST | `/registers/quality/initiation-assessment` | assessInitiationQuality | Initiation Quality/Acceptance assessment (INIT-05/PMI-02) |
| GET | `/registers/quality/ncr-report` | qualityNcrReport | NCR open/overdue/repeat report (PMI-02) |
| GET | `/registers/quality/order-options` | listQualityOrderOptions | The approved, active Procurement orders a Quality record may name (0.15.95) |
| POST | `/registers/quality/records/{record_id}/cancel-snag` | cancelQualitySnagRecord | Cancel an approved Quality snag record that was entered by mistake (System Admin, 0.13.2, Q267) (step-up) |
| POST | `/registers/quality/records/{record_id}/capa-close` | closeQualityCapa | Verify and close the corrective action of an NCR (0.15.11990) |
| POST | `/registers/quality/records/{record_id}/ncr` | raiseQualityNcr | Raise the one non-conformance of a failed inspection (0.15.11990) |
| POST | `/registers/quality/records/{record_id}/reinspect` | reinspectQualityRecord | Re-inspect a failed Quality inspection (0.15.11990) |
| POST | `/registers/quality/roles` | initiationQualityRoles | Project role matrix and authority verdict (318-320) |
| POST | `/registers/risks/{entity_id}/create-issues` | createRiskIssues | Create issue on a Materialized risk (5139) |
| GET | `/registers/risks/{entity_id}/issues` | listRiskRealisedIssues | The issues that realise a risk (0.15.112) |
| GET | `/registers/site-linked/{site_id}` | getSiteLinkedRecords | The records of a site per register, with the records they point to (0.15.511) |
| GET | `/registers/site-relations/{site_id}` | getSiteRelations | The relations map of a site, from the declared links (0.15.859) |
| GET | `/registers/warehouse/order-options` | listWarehouseOrderOptions | The approved, active Procurement orders a warehouse receipt may name (0.15.90) |
| GET | `/registers/{key}/link-derive/{field}` | getRegisterLinkDerive | The values to copy from the picked record into empty fields (0.15.8020) |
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
| GET | `/reports/gecol-hlc-counts` | getGecolHlcCounts | Counts of the grid-power, optical-fiber and Procurement records (read only, admin) |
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
| GET | `/bi/datasets` | getBiDatasets | The datasets of the BI feed (0.15.5070) |
| GET | `/bi/datasets/{key}` | getBiDatasetRows | One page of a BI dataset (0.15.5066) |
| GET | `/bi/dictionary` | getBiDictionary | The metric dictionary of the BI feed (0.15.9916) |
| GET | `/bi/odata` | getBiODataServiceDocument | The OData v4 service document of the BI feed (0.15.9894) |
| GET | `/bi/odata/$metadata` | getBiODataMetadata | The OData v4 CSDL metadata of the BI feed (0.15.9894) |
| GET | `/bi/odata/{set}` | getBiODataEntitySet | One page of a BI OData entity set (0.15.9894) |
| GET | `/bi/odata/{set}/$count` | getBiODataCount | The count of a BI OData entity set after $filter (0.15.9894) |
| GET | `/plan-freezes` | listPlanFreezes | Frozen plans (0.15.480) |
| POST | `/plan-freezes` | createPlanFreeze | Freeze the plan now (0.15.480) |
| DELETE | `/plan-freezes/{freeze_id}` | hidePlanFreeze | Hide a frozen plan (0.15.480) |
| GET | `/plan-freezes/{freeze_id}/report` | getPlanFreezeReport | Variance of what was done against a frozen plan (0.15.480) |
| GET | `/pmo-reports/metrics` | getPmoMetrics | The metrics dictionary (0.15.9649) |
| GET | `/pmo-reports/metrics/{key}` | getPmoMetric | One metric of the dictionary (0.15.9649) |
| PUT | `/pmo-reports/metrics/{key}` | putPmoMetric | Save one metric (0.15.9649) |
| DELETE | `/pmo-reports/metrics/{key}` | deletePmoMetric | Delete one metric (0.15.9649) |
| GET | `/pmo-reports/metrics/{key}/drill` | getPmoMetricDrill | The drill-down of one metric (0.15.9649) |
| GET | `/pmo-reports/metrics/{key}/value` | getPmoReportMetricValue | The value of one metric (0.15.9649) |
| GET | `/pmo-reports/portfolio` | getPmoReportPortfolio | The portfolio aggregation (0.15.9649) |
| GET | `/pmo-reports/runs` | getPmoReportRuns | The report runs (0.15.9649) |
| GET | `/pmo-reports/runs/{id}` | getPmoReportRun | One report run (0.15.9649) |
| GET | `/pmo-reports/schedules` | getPmoReportSchedules | The caller's report schedules (0.15.9649) |
| PUT | `/pmo-reports/schedules` | putPmoReportSchedule | Save a report schedule (0.15.9649) |
| DELETE | `/pmo-reports/schedules/{id}` | deletePmoReportSchedule | Delete a report schedule (0.15.9649) |
| POST | `/pmo-reports/schedules/{id}/run` | runPmoReportSchedule | Run a report schedule now (0.15.9649) |
| GET | `/pmo-reports/settings` | getPmoReportSettings | The PMO reports setting (0.15.9649) |
| PUT | `/pmo-reports/settings` | putPmoReportSettings | Save the PMO reports setting (0.15.9649) |
| GET | `/reports/data-quality` | getDataQualityReport | The read-only Data quality report (0.15.538) |
| GET | `/reports/data-quality/alerts` | getDataQualityAlerts | The threshold alerts of the Data quality board (C5-8) |
| GET | `/reports/data-quality/anomalies` | getDataQualityAnomalies | The anomaly list of the Data quality board (C5-9) |
| POST | `/reports/data-quality/anomalies/{id}/acknowledge` | acknowledgeDataQualityAnomaly | Acknowledge one open anomaly (C5-9) (step-up) |
| POST | `/reports/data-quality/snapshots/prune` | pruneDataQualitySnapshots | Roll old Data quality snapshots up weekly and delete what is past the retention (C5-8) (step-up) |
| GET | `/reports/data-quality/trend` | getDataQualityTrend | The daily trend series of one data quality check (C5-8) |
| GET | `/reports/data-quality/trend.csv` | getDataQualityTrendCsv | The daily trend series of one data quality check as CSV (C5-8) |
| GET | `/reports/library` | listReportLibrary | The report library — folders, tags and the reports the caller may read (C1-1, migration 10260) |
| POST | `/reports/library/assign-folder` | assignReportFolder | Put a report in a folder, or remove it from folders (C1-1, migration 10260) |
| POST | `/reports/library/assign-tags` | assignReportTags | Set the tags of a report, replacing all of them (C1-1, migration 10260) |
| POST | `/reports/library/folders` | saveReportFolder | Create or rename / move a report folder (C1-1, migration 10260) |
| POST | `/reports/library/folders/{id}/delete` | deleteReportFolder | Delete a report folder (C1-1, migration 10260) |
| GET | `/reports/library/suggest` | suggestReportTags | Tag suggestions for one report (C1-1, migration 10260) |
| POST | `/reports/library/tags` | saveReportTag | Create or rename a report tag (C1-1, migration 10260) |
| POST | `/reports/library/tags/merge` | mergeReportTags | Merge two report tags into one (C1-1, migration 10260) |
| POST | `/reports/library/tags/{id}/delete` | deleteReportTag | Delete a report tag (C1-1, migration 10260) |
| GET | `/reports/source-index/governance/settings` | getReportGovernanceSettings | Report governance settings (0.15.11711) |
| PUT | `/reports/source-index/governance/settings` | saveReportGovernanceSettings | Save report governance settings (0.15.11711) |
| GET | `/reports/source-index/quality-monitor` | getReportQualityMonitor | Source quality monitor (0.15.11711) |
| POST | `/reports/source-index/version/{id}/approve` | approveReportVersion | Approve a definition version (0.15.11711) |
| POST | `/reports/source-index/version/{id}/reject` | rejectReportVersion | Reject a definition version (0.15.11711) |
| POST | `/reports/source-index/version/{id}/submit` | submitReportVersion | Submit a definition version for review (0.15.11711) |
| GET | `/reports/source-index/versions/{reportKey}` | listReportVersions | Definition versions of a report (0.15.11711) |
| POST | `/reports/source-index/versions/{reportKey}` | createReportVersion | Create a draft definition version (0.15.11711) |
| GET | `/reports/source-index/versions/{reportKey}/diff` | diffReportVersions | Diff two definition versions (0.15.11711) |
| POST | `/reports/source-index/versions/{reportKey}/rollback` | rollbackReportVersion | Roll back to a definition version (0.15.11711) |
| GET | `/reports/templates` | listReportTemplates | The report templates the caller may use (C1-2, migration 10261) |
| POST | `/reports/templates` | saveReportTemplate | Create or edit a report template (C1-2, migration 10261) |
| GET | `/reports/templates/default` | getReportTemplateDefault | The default template of a team or project scope (C1-2, migration 10261) |
| POST | `/reports/templates/default` | setReportTemplateDefault | Set or clear the default template of a team or project scope (C1-2, migration 10261) |
| GET | `/reports/templates/{id}` | getReportTemplate | One report template with its definition (C1-2, migration 10261) |
| POST | `/reports/templates/{id}/archive` | archiveReportTemplate | Archive a report template (C1-2, migration 10261) |
| POST | `/reports/templates/{id}/instantiate` | instantiateReportTemplate | Create a report from a report template (C1-2, migration 10261) |
| POST | `/reports/templates/{id}/publish` | publishReportTemplate | Publish a draft report template (C1-2, migration 10261) |
| POST | `/reports/templates/{id}/reapply` | reapplyReportTemplate | Re-apply a template version onto a report (C1-2, migration 10261) |
| GET | `/reports/templates/{id}/uses` | listReportTemplateUses | The reports created from a report template (C1-2, migration 10261) |
| GET | `/reports/templates/{id}/versions` | listReportTemplateVersions | The version history of a report template (C1-2, migration 10261) |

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
| POST | `/email-in` | receiveEmailIn | Stage one inbound mail as a review draft (mail gateway, token) (0.15.901) |
| POST | `/engines/import/column-mapping/learn` | learnImportColumnMapping | Learn confirmed import column mappings |
| POST | `/engines/import/column-mapping/suggest` | suggestImportColumnMapping | Suggest learned import column mappings |
| GET | `/engines/labels/drafts` | getLabelDrafts | Arabic label draft queue |
| POST | `/engines/labels/drafts` | saveLabelDraft | Save an Arabic label draft |
| POST | `/engines/labels/drafts/{id}/review` | reviewLabelDraft | Review an Arabic label draft |
| POST | `/engines/scoring/schema/propose` | proposeScoreSchema | Propose a score schema from history |
| GET | `/entity-kinds` | listEntityKinds | The kinds of record that other records point at (0.15.921) |
| GET | `/file-sources` | listFileSources | The owner tables of stored files (0.15.923) |
| POST | `/inbound/{code}` | receiveInbound | Signed inbound push that opens one entry draft (public, signed) |
| POST | `/inbound/{code}/files` | receiveInboundFile | One file of an accepted inbound push, held for a person to attach (public, signed) |
| POST | `/link-proposals/{proposal_id}/apply` | applyLinkProposal | Make the proposed new version (0.15.488) |
| POST | `/link-proposals/{proposal_id}/dismiss` | dismissLinkProposal | Dismiss a proposed update (0.15.488) |
| GET | `/link-types` | listLinkTypes | The kinds of link kept between records (0.15.922) |
| GET | `/me/link-proposals` | getLinkProposals | The caller's proposed updates from link triggers (0.15.488) |
| POST | `/perf/plan` | perfPlan | Compute-only safe-performance decision under the caller's effective settings |
| GET | `/perf/settings` | getPerfSettings | The caller's effective safe-performance settings (PERF-20261213-08/09/10) |
| PUT | `/perf/settings` | savePerfSettings | Save one stored safe-performance settings layer (PERF-20261213-08/09/10) |
| GET | `/perf/settings/export` | exportPerfSettings | Export the effective safe-performance settings and their layers |
| POST | `/perf/settings/rollback` | rollbackPerfSettings | Roll one safe-performance settings layer back to a stored version |
| GET | `/pmo-baseline/actuals/{site_id}` | getPmoActualsSummary | The actuals of one site (0.15.9684) |
| GET | `/pmo-baseline/counters` | getPmoBaselineCounters | The baseline counters (0.15.9686) |
| GET | `/pmo-baseline/evm` | pmoEvm | Control accounts with period variance analysis |
| POST | `/pmo-baseline/evm-records/{kind}` | pmoEvmSave | Save a control account or a period (audited) |
| GET | `/pmo-baseline/evm/settings` | pmoEvmSettings | EVM control account settings |
| POST | `/pmo-baseline/evm/settings` | pmoEvmSettingsSave | Save EVM settings (audited) |
| GET | `/pmo-baseline/evm/{site_id}` | getPmoEvmStatus | The earned value of one site (0.15.9681) |
| GET | `/pmo-baseline/evm/{site_id}/availability` | getPmoEvmAvailability | The earned-value availability of one site (0.15.9683) |
| GET | `/pmo-baseline/periods` | listFinancialPeriods | The financial periods (0.15.9682) |
| POST | `/pmo-baseline/periods` | saveFinancialPeriod | Save a financial period (0.15.9682) |
| GET | `/pmo-baseline/periods/match` | matchFinancialPeriod | The financial period of a date (0.15.9682) |
| POST | `/pmo-baseline/periods/{id}/close` | closeFinancialPeriod | Close a financial period (0.15.9682) |
| POST | `/pmo-baseline/person-rates` | savePersonRate | Save a person hourly rate (0.15.9684) |
| POST | `/pmo-baseline/plc-budget/assess` | pmoPlcBudgetAssess | Assess a budget and reserve position (compute only, writes nothing) |
| GET | `/pmo-baseline/plc-budget/budgets` | pmoPlcBudgetList | List persisted budgets with reserve drawdowns |
| POST | `/pmo-baseline/plc-budget/budgets` | pmoPlcBudgetCreate | Create a persisted budget with contingency and management reserve (idempotent, audited) |
| GET | `/pmo-baseline/plc-budget/budgets/{id}` | pmoPlcBudgetGet | One persisted budget with its reserve drawdowns |
| POST | `/pmo-baseline/plc-budget/budgets/{id}/drawdown` | pmoPlcReserveDrawdown | Draw down contingency (inside tolerance) or management reserve (governance decision required) |
| POST | `/pmo-baseline/plc-business-case-finance/assess` | pmoPlcBusinessCaseFinanceAssess | Assess Business Case finance limits and tolerance (INIT-02, compute only, writes nothing) |
| GET | `/pmo-baseline/plc-governance/alternates` | pmoPlcAlternateList | List alternates visible to the caller (PLC-066) |
| POST | `/pmo-baseline/plc-governance/alternates` | pmoPlcAlternateCreate | Name an alternate as the stored activation setting allows (PLC-066) |
| POST | `/pmo-baseline/plc-governance/alternates/{id}/activate` | pmoPlcAlternateActivate | Activate an alternate; decision-only visibility (PLC-066) |
| POST | `/pmo-baseline/plc-governance/assess` | pmoPlcGovernanceAssess | Assess a decision against the stored PLC responsibility matrix and policy (compute only, writes nothing) |
| GET | `/pmo-baseline/plc-governance/decisions` | pmoPlcDecisionList | List PLC decisions visible to the caller (PLC-063..068) |
| POST | `/pmo-baseline/plc-governance/decisions` | pmoPlcDecisionOpen | Open a PLC decision with the stored matrix and policy snapshot frozen (PLC-063/064) |
| GET | `/pmo-baseline/plc-governance/decisions/{id}` | pmoPlcDecisionGet | One PLC decision with recorded votes and current revocations |
| POST | `/pmo-baseline/plc-governance/decisions/{id}/vote` | pmoPlcDecisionVote | Record a vote and re-assess from persisted votes plus current revocations (PLC-064..068) |
| GET | `/pmo-baseline/plc-governance/delegations` | pmoPlcDelegationList | List delegations visible to the caller (PLC-065) |
| POST | `/pmo-baseline/plc-governance/delegations` | pmoPlcDelegationCreate | Create a delegation within the stored ceilings (PLC-065) |
| POST | `/pmo-baseline/plc-governance/delegations/{id}/revoke` | pmoPlcDelegationRevoke | Revoke a delegation with a reason (PLC-065/067) |
| POST | `/pmo-baseline/plc-governance/layer` | pmoPlcGovernanceLayerResolve | Resolve the deciding governance layer over the one stored decision quorum |
| GET | `/pmo-baseline/plc-governance/revocations` | pmoPlcRevocationList | List revocations and currently revoked ids (PLC-067) |
| POST | `/pmo-baseline/plc-governance/revocations` | pmoPlcRevocationCreate | Revoke authority with audited reassignment (PLC-067, admin) |
| GET | `/pmo-baseline/plc-governance/settings` | pmoPlcGovernanceSettings | PLC governance settings (PLC-063..068, stored matrix and decision policy, off by default) |
| POST | `/pmo-baseline/plc-governance/settings` | pmoPlcGovernanceSettingsSave | Save PLC governance settings (admin, reason, version, audited; a locked matrix row is never removed or loosened) |
| POST | `/pmo-baseline/plc-governance/tick` | pmoPlcGovernanceTick | Graded escalation tick; a timeout escalates and never approves (PLC-068) |
| POST | `/pmo-baseline/plc-tolerance/assess` | pmoPlcToleranceAssess | Assess a commitment against the stored PLC tolerance caps (compute only, writes nothing) |
| GET | `/pmo-baseline/plc-tolerance/deviations` | pmoPlcDeviationList | List the deviation register visible to the caller (PLC-071) |
| POST | `/pmo-baseline/plc-tolerance/deviations` | pmoPlcDeviationOpen | Register a tolerance deviation against the frozen baseline (PLC-069/070/071) |
| GET | `/pmo-baseline/plc-tolerance/deviations/{id}` | pmoPlcDeviationGet | One registered deviation (PLC-071) |
| POST | `/pmo-baseline/plc-tolerance/deviations/{id}/settle` | pmoPlcDeviationSettle | Settle a deviation by explicit decision of a non-requester (PLC-070) |
| GET | `/pmo-baseline/plc-tolerance/settings` | pmoPlcToleranceSettings | PLC tolerance settings (PLC-069/070/071, stored caps, off by default) |
| POST | `/pmo-baseline/plc-tolerance/settings` | pmoPlcToleranceSettingsSave | Save PLC tolerance settings (admin, reason, version, audited; a locked cap is never removed or loosened) |
| POST | `/pmo-baseline/procurement-match/assess` | pmoProcurementMatchAssess | Assess a three-way procurement match (compute only, writes nothing) |
| GET | `/pmo-baseline/progress/{site_id}` | getPmoTaskProgress | The operational progress of one site (0.15.9683) |
| POST | `/pmo-baseline/rollup` | getPmoBaselineRollup | The baseline rollup (0.15.9686) |
| GET | `/pmo-baseline/scenarios` | listPmoScenarios | The scenarios (0.15.9685) |
| POST | `/pmo-baseline/scenarios` | createPmoScenario | Create a scenario (0.15.9685) |
| GET | `/pmo-baseline/scenarios/{id}` | getPmoScenario | One scenario (0.15.9685) |
| POST | `/pmo-baseline/scenarios/{id}/links` | linkPmoScenario | Link a source to a scenario (0.15.9685) |
| POST | `/pmo-baseline/scenarios/{id}/status` | setPmoScenarioStatus | Move a scenario (0.15.9685) |
| GET | `/pmo-baseline/status` | getPmoBaselineStatus | The baseline and measurement status (0.15.9686) |
| GET | `/pmo-baseline/versions` | listBaselineVersions | The baseline versions (0.15.9680) |
| POST | `/pmo-baseline/versions/draft` | createBaselineDraft | Create a baseline draft (0.15.9680) |
| GET | `/pmo-baseline/versions/{id}` | getBaselineVersion | One baseline version (0.15.9680) |
| POST | `/pmo-baseline/versions/{id}/approve` | approveBaselineVersion | Approve a baseline version (0.15.9680) |
| POST | `/pmo-baseline/versions/{id}/costs` | saveBaselineCost | Save a planned cost (0.15.9681) |
| POST | `/pmo-baseline/versions/{id}/entries` | saveBaselineEntry | Save one baseline entry (0.15.9680) |
| POST | `/pmo-baseline/versions/{id}/match-costs` | matchBaselineCosts | Match actual costs to a baseline (0.15.9681) |
| GET | `/pmo-features/governance` | pmoGovernance | Delegation limits, tolerances, appraisals and status reports |
| GET | `/pmo-features/governance/delegation-check` | pmoDelegationCheck | Check a financial delegation limit |
| GET | `/pmo-features/governance/settings` | pmoGovernanceSettings | PMO governance settings |
| PUT | `/pmo-features/governance/settings` | pmoGovernanceSettingsSave | Save PMO governance settings (audited) |
| GET | `/pmo-features/governance/tolerance-check` | pmoToleranceCheck | Check a variance against its tolerance |
| POST | `/pmo-features/governance/{kind}` | pmoGovernanceSave | Save a delegation limit, tolerance, appraisal or status report (audited) |
| GET | `/pmo-wbs/{site_id}/coding/next` | pmoWbsCodingNext | The next WBS child code by the coding settings |
| POST | `/pmo-wbs/{site_id}/control-accounts` | pmoControlAccountSave | Save a control account (audited) |
| GET | `/pmo-wbs/{site_id}/dictionary` | pmoWbsDictionary | The WBS dictionary of one site with RACI |
| GET | `/pmo-wbs/{site_id}/structures` | pmoWbsStructures | OBS/CBS/RBS/WPS structures and control accounts of one site |
| POST | `/pmo-wbs/{site_id}/structures/nodes` | pmoWbsStructureNodeSave | Save an OBS/CBS/RBS/WPS structure node (audited) |
| GET | `/pmo-wbs/{site_id}/structures/settings` | pmoWbsStructuresSettings | WBS structures settings |
| PUT | `/pmo-wbs/{site_id}/structures/settings` | pmoWbsStructuresSettingsSave | Save WBS structures settings (audited) |
| PUT | `/pmo-wbs/{site_id}/wbs/nodes/{node_id}/structure` | pmoWbsNodeStructureSave | Save the dictionary and structure assignment of one WBS node (audited) |
| POST | `/pmo/risk-appetite/{kind}` | pmoRiskAppetiteSave | Save appetite, reserve or a reserve draw (audited) |
| GET | `/pmo/risks/appetite` | pmoRiskAppetite | Risk appetite and reserves |
| GET | `/pmo/risks/appetite/check` | pmoRiskAppetiteCheck | Check exposure against appetite and reserve adequacy |
| GET | `/pmo/risks/appetite/settings` | pmoRiskAppetiteSettings | Risk appetite settings |
| PUT | `/pmo/risks/appetite/settings` | pmoRiskAppetiteSettingsSave | Save risk appetite settings (audited) |
| GET | `/portfolio/insight` | getPortfolioInsight | The portfolio insight records in one document (0.15.10947) |
| GET | `/portfolio/insight/benchmark` | getPortfolioBenchmark | Internal benchmarking for one metric and period (0.15.10947) |
| GET | `/portfolio/insight/capability-map` | getCapabilityMap | Telecom capability map by domain (0.15.10947) |
| GET | `/portfolio/insight/contractor-360` | getContractor360 | Contractor 360 aggregation (0.15.10947) |
| GET | `/portfolio/insight/coverage-layer` | getCoverageLayer | Coverage layer for the existing site map (0.15.10947) |
| GET | `/portfolio/insight/lessons` | getLessonsForNewProject | Lessons linked to a new project (0.15.10947) |
| GET | `/portfolio/insight/stakeholder-engagement` | getStakeholderEngagement | Stakeholder engagement picture (0.15.10947) |
| POST | `/portfolio/insight/{kind}` | savePortfolioInsight | Save one portfolio insight record (reason, audited) |
| POST | `/sales-readiness/audit/export` | exportSalesAudit | Export a sealed slice of the audit log (0.15.9964) |
| GET | `/sales-readiness/audit/exports` | listSalesAuditExports | The sealed audit exports and seals (0.15.9964) |
| POST | `/sales-readiness/audit/exports/{id}/verify` | verifySalesAuditExport | Verify a sealed audit export (0.15.9964) |
| POST | `/sales-readiness/audit/seal` | sealSalesAudit | Seal the audit log since the previous seal (0.15.9964) |
| GET | `/sales-readiness/backups` | getSalesBackups | The backup and restore journal (0.15.9963) |
| POST | `/sales-readiness/backups/record` | recordSalesBackup | Record a backup run (0.15.9963) |
| POST | `/sales-readiness/backups/{id}/drill` | recordSalesBackupDrill | Record a restore drill (0.15.9963) |
| POST | `/sales-readiness/backups/{id}/restore-request` | requestSalesBackupRestore | Request a restore (0.15.9963) |
| GET | `/sales-readiness/entitlements` | licenseEntitlements | Seat/module/expiry entitlements, support contracts and offline packages |
| GET | `/sales-readiness/entitlements/module/{module}` | licenseModuleAllowed | Whether a module is licensed |
| GET | `/sales-readiness/entitlements/settings` | salesEntitlementsSettings | Entitlement settings |
| PUT | `/sales-readiness/entitlements/settings` | salesEntitlementsSettingsSave | Save entitlement settings (audited, step-up) |
| POST | `/sales-readiness/entitlements/{kind}` | salesEntitlementsSave | Save entitlements, a support contract, a diagnostics or offline package (audited, step-up) |
| GET | `/sales-readiness/installation/runs` | listInstallerRuns | The recorded installer runs (0.15.9960) |
| POST | `/sales-readiness/installation/runs` | recordInstallerRun | Record an installer run (0.15.9960) |
| GET | `/sales-readiness/license` | getSalesLicense | The license of this installation (0.15.9961) |
| POST | `/sales-readiness/license/activate` | activateSalesLicense | Activate the license key (0.15.9961) |
| POST | `/sales-readiness/license/import-signed` | salesLicenseImportSigned | Import a vendor-signed license (Ed25519 verified offline, audited, step-up) |
| POST | `/sales-readiness/license/revoke` | revokeSalesLicense | Revoke the license (0.15.9961) |
| GET | `/sales-readiness/protection` | salesProtection | Protection screen state (version, key fingerprint, license, integrity, log) |
| GET | `/sales-readiness/protection/settings` | salesProtectionSettings | Signed-license protection settings |
| PUT | `/sales-readiness/protection/settings` | salesProtectionSettingsSave | Save signed-license protection settings (audited, step-up) |
| GET | `/sales-readiness/setup` | getSalesSetup | The setup wizard state (0.15.9962) |
| POST | `/sales-readiness/setup/complete` | completeSalesSetup | Complete the setup wizard (0.15.9962) |
| POST | `/sales-readiness/setup/step` | recordSalesSetupStep | Record one setup step (0.15.9962) |
| GET | `/sales-readiness/status` | getSalesReadinessStatus | The sales-readiness status of this installation (0.15.9960) |
| GET | `/sales-readiness/support/cases` | listSalesCases | The support cases (0.15.9965) |
| POST | `/sales-readiness/support/cases` | openSalesCase | Open a support case (0.15.9965) |
| PATCH | `/sales-readiness/support/cases/{id}` | setSalesCaseStatus | Move a support case (0.15.9965) |
| GET | `/sales-readiness/support/sla` | getSalesSla | The support SLA plans (0.15.9965) |
| PUT | `/sales-readiness/support/sla/{plan}` | saveSalesSla | Save one SLA plan (0.15.9965) |
| GET | `/sales-readiness/update-trust/settings` | salesUpdateTrustSettings | Signed-update trust settings |
| PUT | `/sales-readiness/update-trust/settings` | salesUpdateTrustSettingsSave | Save signed-update trust settings (audited, step-up) |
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
| GET | `/settings/api-perf` | getApiPerf | API performance settings, per-route p50/p95/p99 and aggregated alerts (9612) |
| PUT | `/settings/api-perf` | putApiPerfSettings | Save API performance settings (admin, reason, audited; omitted fields keep current values) |
| POST | `/settings/api-perf/alerts/{id}/ack` | ackApiPerfAlert | Acknowledge an aggregated API performance alert (admin, reason, audited) |
| GET | `/settings/api-tokens` | getApiTokenSetting | The API token setting (System Admin only) (0.15.731) |
| PUT | `/settings/api-tokens` | setApiTokenSetting | Turn API tokens on or off and set the limits (System Admin, reason, step-up, If-Match, audited) (0.15.731) (step-up) |
| GET | `/settings/approvals/limits` | getApprovalLimits | The approval limits (0.15.1420) |
| PUT | `/settings/approvals/limits` | setApprovalLimits | Save the approval limits (System Admin, step-up, reason, If-Match, audited) (step-up) |
| GET | `/settings/ask-features` | getAskFeaturesState | The Ask settings and their state |
| PUT | `/settings/ask-features` | putAskFeatures | Change the Ask settings |
| GET | `/settings/automation-flows` | getAutomationFlows | The automation rules, the reused alert rules and link triggers, and the form catalogues |
| POST | `/settings/automation-flows` | createAutomationFlow | Create an automation rule (starts OFF) |
| GET | `/settings/automation-flows/governance-preview` | getGovernanceAutomationPreview | Governance automation candidate counts, writes nothing (0.15.10930) |
| PUT | `/settings/automation-flows/governance-settings` | setGovernanceAutomationSettings | Five governance automations, complete settings, all OFF by default (0.15.10930) |
| PUT | `/settings/automation-flows/orchestration-settings` | setOrchestrationSettings | Orchestration switches (master, per action, event intake; all OFF by default) |
| PUT | `/settings/automation-flows/{id}` | updateAutomationFlow | Update an automation rule |
| GET | `/settings/automation-flows/{id}/log` | getAutomationFlowLog | The fire log of one automation rule (0.15.4297) |
| GET | `/settings/automation-flows/{id}/preview` | getAutomationFlowPreview | What an automation rule would do today, nothing is done (0.15.4297) |
| GET | `/settings/bi-feed` | getBiFeedSetting | The BI feed setting (0.15.5065) |
| PUT | `/settings/bi-feed` | putBiFeedSetting | Change the BI feed setting (0.15.5065) |
| GET | `/settings/calendars` | listCalendars | Work calendars with weekend days and holidays |
| GET | `/settings/capacity-plan` | getCapacityPlanSettings | The capacity planning settings (skills, crews, efforts) (0.15.595) |
| PUT | `/settings/capacity-plan` | setCapacityPlanSettings | Set the capacity planning settings (reason, step-up, If-Match, audited) (0.15.595) (step-up) |
| GET | `/settings/change-log` | getSettingsChangeLog | Change log of the Dashboard settings or the Goals settings (0.15.433) |
| GET | `/settings/channels-features` | getChannelsFeaturesSettings | The channels switches (Settings > Connect > Channels) |
| PUT | `/settings/channels-features` | setChannelsFeaturesSettings | Change the channels switches |
| GET | `/settings/client-errors` | getClientErrorSettings | Client error receiver settings (9372) |
| PUT | `/settings/client-errors` | putClientErrorSettings | Save client error settings (admin, reason, audited; omitted fields keep current values) |
| GET | `/settings/client-errors/alerts` | getClientErrorAlerts | Client error alerts (admin) |
| POST | `/settings/client-errors/alerts/{id}/ack` | ackClientErrorAlert | Acknowledge a client error alert (admin, reason, audited) |
| GET | `/settings/client-setup` | getClientSetup | Client Setup state (client branding and trial period) |
| PUT | `/settings/client-setup/branding` | setClientBranding | Change client branding (white-label; reason, step-up, If-Match, audited) |
| GET | `/settings/client-setup/commercial-checklist` | getClientSetupChecklistSettings | Client Setup commercial checklist settings (client.commercial_checklist) |
| PUT | `/settings/client-setup/commercial-checklist` | setClientSetupChecklistSettings | Change commercial checklist settings (reason, If-Match, audited) |
| GET | `/settings/client-setup/commercial-checklist/items` | listClientSetupChecklistItems | Checklist steps with live verification and progress summary |
| POST | `/settings/client-setup/commercial-checklist/items` | createClientSetupChecklistItem | Add a custom checklist step (reason, audited) |
| PATCH | `/settings/client-setup/commercial-checklist/items/{item_id}` | updateClientSetupChecklistItem | Update a checklist step (status, owner, due date, evidence; reason, audited) |
| POST | `/settings/client-setup/commercial-checklist/reset` | resetClientSetupChecklist | Re-add missing default steps (never deletes progress; reason, audited) |
| GET | `/settings/client-setup/footer` | getSystemFooter | Standard system footer settings |
| PUT | `/settings/client-setup/footer` | setSystemFooter | Change the standard system footer (reason, step-up, If-Match, audited) |
| GET | `/settings/client-setup/migration-import` | getClientSetupMigrationImport | Client Setup migration/import settings (client.migration_import) |
| PUT | `/settings/client-setup/migration-import` | setClientSetupMigrationImport | Change migration/import settings (reason, If-Match, audited) |
| GET | `/settings/client-setup/migration-import/entities` | getClientSetupImportEntities | Entities and fields migration/import can bring in |
| GET | `/settings/client-setup/migration-import/runs` | listClientSetupImportRuns | Migration/import runs, newest first |
| POST | `/settings/client-setup/migration-import/runs` | createClientSetupImportRun | Stage a file and preview it (writes no target rows) |
| GET | `/settings/client-setup/migration-import/runs/{run_id}` | getClientSetupImportRun | One migration/import run with its rows |
| POST | `/settings/client-setup/migration-import/runs/{run_id}/apply` | applyClientSetupImportRun | Apply a previewed run, row by row |
| GET | `/settings/client-setup/migration-import/runs/{run_id}/report.csv` | getClientSetupImportReport | The run report as CSV (what imported, what failed and why) |
| POST | `/settings/client-setup/migration-import/runs/{run_id}/undo` | undoClientSetupImportRun | Undo an applied run |
| PUT | `/settings/client-setup/trial` | setClientTrial | Change the trial period settings (reason, step-up, If-Match, audited) |
| GET | `/settings/client-setup/trial/status` | getClientTrialStatus | Trial status (the light read behind the trial banner) |
| GET | `/settings/company-document-types` | getCompanyDocumentTypes | Document types of the companies (label EN/AR, required for company types, alert lead days) |
| PUT | `/settings/company-document-types` | setCompanyDocumentTypes | Save the document types (reason, If-Match, audited) |
| GET | `/settings/company-onboarding-items` | getCompanyOnboardingItems | The onboarding checklist items of the companies (label EN/AR, the company types each applies to) |
| PUT | `/settings/company-onboarding-items` | setCompanyOnboardingItems | Save the checklist items (reason, If-Match, audited) |
| GET | `/settings/company-score` | getCompanyScoreSettings | Weights, adjustment bound and delay ceiling of the company score |
| PUT | `/settings/company-score` | setCompanyScoreSettings | Save the settings (reason, If-Match, audited) |
| GET | `/settings/company-score/custom-factors` | getCompanyScoreCustomFactors | Custom score factors and the measures they may read |
| PUT | `/settings/company-score/custom-factors` | setCompanyScoreCustomFactors | Save the custom factors (reason, If-Match, audited) |
| GET | `/settings/connect-advanced` | getConnectAdvancedSettings | Read the Connect advanced settings |
| PUT | `/settings/connect-advanced` | setConnectAdvancedSettings | Change the Connect advanced settings |
| GET | `/settings/connect-ask` | getConnectAskSettings | Read the Ask settings |
| PUT | `/settings/connect-ask` | setConnectAskSettings | Change the Ask settings |
| GET | `/settings/connect-channel-threads` | getConnectChannelThreadsSettings | Read the channel-threads settings |
| PUT | `/settings/connect-channel-threads` | setConnectChannelThreadsSettings | Change the channel-threads settings |
| GET | `/settings/connect-drafts` | getConnectDraftsSettings | Read the drafts settings |
| PUT | `/settings/connect-drafts` | setConnectDraftsSettings | Change the drafts settings |
| GET | `/settings/connect-external-channels` | getConnectExternalChannelsSettings | Read the external-channels settings |
| PUT | `/settings/connect-external-channels` | setConnectExternalChannelsSettings | Change the external-channels settings |
| GET | `/settings/connect-link-previews` | getConnectLinkPreviewsSettings | Read the link-previews settings |
| PUT | `/settings/connect-link-previews` | setConnectLinkPreviewsSettings | Change the link-previews settings |
| GET | `/settings/connect-mobile-features` | getConnectMobileFeatures | The Connect Mobile settings and full contract (0.15.9732) |
| PUT | `/settings/connect-mobile-features` | setConnectMobileFeatures | Save the Connect Mobile settings contract (reason, step-up, If-Match, audited) |
| GET | `/settings/connect-mobile-push-keys` | getConnectMobilePushKeys | Which Connect Mobile push provider keys are entered (0.15.9732) |
| PUT | `/settings/connect-mobile-push-keys` | setConnectMobilePushKey | Enter or clear a Connect Mobile push provider key (0.15.9732) |
| GET | `/settings/connect-pins` | getConnectPinsSettings | Read the pins settings |
| PUT | `/settings/connect-pins` | setConnectPinsSettings | Change the pins settings |
| GET | `/settings/connect-presence` | getConnectPresenceSettings | Read the presence settings |
| PUT | `/settings/connect-presence` | setConnectPresenceSettings | Change the presence settings |
| GET | `/settings/connect-search` | getConnectSearchSettings | The chat search settings |
| PUT | `/settings/connect-search` | setConnectSearchSettings | Change the chat search settings |
| POST | `/settings/contractor-merge` | mergeContractors | Merge a duplicate contractor into the one that stays (reason, audited) |
| GET | `/settings/contractor-merge/log` | getContractorMergeLog | The log of contractor merges |
| GET | `/settings/contractor-merge/preview` | getContractorMergePreview | Preview the merge of a duplicate contractor (read only) |
| GET | `/settings/contractor-performance` | getContractorPerformanceThresholds | Thresholds of the contractor performance view |
| PUT | `/settings/contractor-performance` | setContractorPerformanceThresholds | Save the thresholds (reason, If-Match, audited) |
| GET | `/settings/contractor-rules` | getContractorRules | Contractor rules (certificate alert lead time, alert roles, CW Delivery Model, internal team types, closed order statuses) |
| PUT | `/settings/contractor-rules` | setContractorRules | Save the contractor rules (reason, If-Match, audited) (step-up) |
| GET | `/settings/coverage` | getSettingsCoverage | Feature switch badges, settings page coverage and backend doors without UI (Report2 F5/F6/F7) |
| POST | `/settings/coverage/backend-doors` | registerBackendDoor | Register or update a backend door in the coverage registry (reason, audited) |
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
| GET | `/settings/dashboard/milestone-weight-suggestion` | getMilestoneWeightSuggestion | The milestone weight suggestion setting (0.15.10570) |
| PUT | `/settings/dashboard/milestone-weight-suggestion` | setMilestoneWeightSuggestion | Save the milestone weight suggestion setting (reason, If-Match, audited) |
| GET | `/settings/dashboard/portfolio` | getPortfolio | The on/off switch of the portfolio rollup (N-133, 0.15.2003) |
| PUT | `/settings/dashboard/portfolio` | setPortfolio | Turn the portfolio rollup on or off (reason, If-Match, audited) |
| GET | `/settings/dashboard/portfolio-exceptions` | getPortfolioExceptions | The exception-first portfolio dashboard settings (0.15.11614) |
| PUT | `/settings/dashboard/portfolio-exceptions` | setPortfolioExceptions | Save the exception-first portfolio dashboard settings (reason, If-Match, audited) |
| GET | `/settings/dashboard/portfolio-insight` | getPortfolioInsightSettings | The portfolio insight settings (0.15.10947) |
| PUT | `/settings/dashboard/portfolio-insight` | setPortfolioInsightSettings | Save the portfolio insight settings (reason, If-Match, audited) |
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
| GET | `/settings/data-quality/anomaly` | getDataQualityAnomalySettings | The Data quality anomaly settings (C5-9) |
| PUT | `/settings/data-quality/anomaly` | setDataQualityAnomalySettings | Set the Data quality anomaly settings (reason, step-up, If-Match, audited) (C5-9) (step-up) |
| GET | `/settings/data-quality/trends` | getDataQualityTrendsSettings | The Data quality trends settings (C5-8) |
| PUT | `/settings/data-quality/trends` | setDataQualityTrendsSettings | Set the Data quality trends settings (reason, step-up, If-Match, audited) (C5-8) (step-up) |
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
| GET | `/settings/due-date-escalation` | getDueDateEscalation | The due-date overdue reminders and escalation ladder (R3, migration 9886) |
| PUT | `/settings/due-date-escalation` | setDueDateEscalation | Save the due-date escalation settings (R3, migration 9886) |
| GET | `/settings/duplicate-rows` | getDuplicateRowsSettings | How a record that is in an upload file twice is treated (imports.duplicate_rows) |
| PUT | `/settings/duplicate-rows` | setDuplicateRowsSettings | Change how a duplicate row in a file is treated (reason, If-Match, audited) |
| GET | `/settings/email-in-drafts` | getEmailInDrafts | The inbound-mail drafts for review (System Admin only) (0.15.901) |
| POST | `/settings/email-in-drafts/{draft_id}/review` | reviewEmailInDraft | Discard a draft or mark it converted (System Admin, note, audited) (0.15.901) |
| GET | `/settings/email-in-settings` | getEmailInSettings | The inbound-mail setting (System Admin only) (0.15.901) |
| PUT | `/settings/email-in-settings` | setEmailInSettings | Set the inbound-mail door (System Admin, reason, step-up, If-Match, audited) (0.15.901) (step-up) |
| GET | `/settings/engine/constants` | getMainConstants | The main constants groups declared in the registry |
| GET | `/settings/engine/defaults` | getSettingsEngineDefaults | Shipped default vs current value per key, generated from the registry (0.15.9640) |
| GET | `/settings/engine/search` | searchSettingsRegistry | Search the settings registry (0.15.9640) |
| PUT | `/settings/engine/value` | saveSettingValue | Save one setting value through the one write door (0.15.9640) |
| DELETE | `/settings/engine/value` | deleteSettingValue | Clear one setting layer through the one write door (0.15.9640) |
| GET | `/settings/engine/where-used` | getSettingsWhereUsed | Where each setting is used, generated from the registry (0.15.9640) |
| POST | `/settings/engines-hub/run` | runEnginesHubOperation | Run a typed engines-hub operation (engine_registry, door_migration_plan, quality_gate, hub_health, retry_plan, replay_decision) |
| GET | `/settings/engines-hub/settings` | getEnginesHubSettings | Stored hierarchical engines.hub settings (resolved and effective) |
| PUT | `/settings/engines-hub/settings` | saveEnginesHubSettings | Save engines.hub settings at a scope (admin.settings administer, reason, audited) |
| GET | `/settings/engines-hub/surface` | getEnginesHubSurface | Engines hub surface (APPROVED-12 unified calendar/comments/data-quality, PLATREV-26 integration-hub monitoring) |
| PATCH | `/settings/entity-kinds/{kind}` | patchEntityKind | Edit the name, active flag or order of an entity kind (reason, If-Match, audited) |
| GET | `/settings/expiry-radar` | getExpiryRadarSetting | Expiry radar setting (0.15.640) |
| PUT | `/settings/expiry-radar` | setExpiryRadarSetting | Save the expiry radar (0.15.640) |
| GET | `/settings/field-forms` | getFieldForms | The field form kinds (0.15.1496) |
| PUT | `/settings/field-forms` | setFieldForms | Set the field form kinds (reason, step-up, If-Match, audited) (0.15.1496) (step-up) |
| GET | `/settings/file-limits` | getFileLimits | The files and exports limits (0.15.2771) |
| PUT | `/settings/file-limits` | setFileLimits | Save the files and exports limits (reason, If-Match, audited) |
| PATCH | `/settings/file-sources/{source}` | patchFileSource | Edit the name, active flag or order of a file source (reason, If-Match, audited) |
| GET | `/settings/finance-budgets` | getFinanceBudgets | The planned budgets (0.15.673) |
| PUT | `/settings/finance-budgets` | setFinanceBudgets | Save the planned budgets (reason, If-Match, audited) |
| GET | `/settings/gecol-order-warnings` | getGecolOrderWarnings | The order warnings of the grid-power register (Q151) |
| PUT | `/settings/gecol-order-warnings` | setGecolOrderWarnings | Save the grid-power order warnings (reason, If-Match, audited) |
| GET | `/settings/goals` | getGoals | The goals and the catalogue of milestone tasks and regions (0.15.160) |
| PUT | `/settings/goals` | setGoals | Save the goals (reason, If-Match, audited, versioned) |
| GET | `/settings/guest-access` | getGuestAccess | The guest access setting (System Admin only) (0.15.730) |
| PUT | `/settings/guest-access` | setGuestAccess | Turn guest access on or off and set its limits (System Admin, reason, step-up, If-Match, audited) (0.15.730) (step-up) |
| GET | `/settings/health-checks` | getHealthCheckSettings | Health check settings (9373) |
| PUT | `/settings/health-checks` | putHealthCheckSettings | Save health check settings (admin, reason, audited; omitted fields keep current values; defaults equal the former constants) |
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
| GET | `/settings/imports` | getImportsSettings | The background threshold of the imports (imports.async_rows) |
| PUT | `/settings/imports` | setImportsSettings | Change the background threshold (reason, If-Match, audited) |
| GET | `/settings/imports/excel-security` | getExcelSecuritySettings | The complete Excel security settings (imports.excel_security) |
| PUT | `/settings/imports/excel-security` | setExcelSecuritySettings | Change the Excel security settings (reason, If-Match, audited) |
| GET | `/settings/imports/match` | getImportsMatch | The score thresholds of the data intake match engine (imports.match) |
| PUT | `/settings/imports/match` | setImportsMatch | Change the thresholds (reason, If-Match, audited) |
| POST | `/settings/imports/match/test` | testImportsMatch | Try written names against the match engine (writes nothing) |
| GET | `/settings/imports/merge` | getImportsMerge | Who may merge duplicate sites (imports.merge) |
| PUT | `/settings/imports/merge` | setImportsMerge | Change who may merge duplicate sites (reason, If-Match, audited) |
| GET | `/settings/imports/upload-policy` | getImportsUploadPolicy | The upload policy of the imports (imports.upload_policy) |
| PUT | `/settings/imports/upload-policy` | setImportsUploadPolicy | Change the upload policy (reason, If-Match, audited) |
| GET | `/settings/integration/connectors` | getIntegrationConnectors | The connector registry (0.15.9580) |
| POST | `/settings/integration/connectors` | registerIntegrationConnector | Register or update a connector (0.15.9580) |
| GET | `/settings/integration/global` | getIntegrationGlobal | The Integration global settings (0.15.9569) |
| PUT | `/settings/integration/global` | putIntegrationGlobal | Save the Integration global settings |
| GET | `/settings/integration/identities` | listIntegrationIdentities | The machine identities, metadata only (0.15.9917) |
| POST | `/settings/integration/identities` | createIntegrationIdentity | Add a machine identity (the token is shown once) |
| POST | `/settings/integration/identities/{id}/revoke` | revokeIntegrationIdentity | Revoke an identity |
| PUT | `/settings/integration/inbound-sources/{id}/link` | putInboundSourceLink | Bind an inbound source to a link (match mode, match key, ops) |
| GET | `/settings/integration/links` | listIntegrationLinks | Every Integration link (0.15.9569) |
| POST | `/settings/integration/links` | createIntegrationLink | Add a link (off, mode test) |
| PUT | `/settings/integration/links/{id}` | updateIntegrationLink | Save a link (If-Match is the row_version) |
| POST | `/settings/integration/links/{id}/archive` | archiveIntegrationLink | Archive or restore a link |
| PUT | `/settings/integration/links/{id}/value-maps` | putIntegrationValueMaps | Replace the value maps of a link (whole set) |
| GET | `/settings/integration/subscriptions` | listIntegrationSubscriptions | The subscriptions (outbound targets) of a link |
| POST | `/settings/integration/subscriptions` | createIntegrationSubscription | Add a subscription |
| PUT | `/settings/integration/subscriptions/{id}` | updateIntegrationSubscription | Save a subscription (If-Match is the row_version) |
| POST | `/settings/integration/subscriptions/{id}/archive` | archiveIntegrationSubscription | Archive or restore a subscription |
| GET | `/settings/integration/templates` | listIntegrationEdiTemplates | The EDI templates (0.15.9578) |
| POST | `/settings/integration/templates` | createIntegrationEdiTemplate | Add an EDI template (data, not code) |
| PUT | `/settings/integration/templates/{id}` | updateIntegrationEdiTemplate | Save an EDI template (If-Match is the row_version) |
| POST | `/settings/integration/templates/{id}/archive` | archiveIntegrationEdiTemplate | Archive or restore an EDI template |
| GET | `/settings/integrations/external` | getExternalIntegrations | The external integrations, their config and on/off |
| GET | `/settings/integrations/external/teams/messages` | listTeamsMessages | The team chat message log |
| POST | `/settings/integrations/external/teams/notify` | teamsNotify | Post a notification to the team channel now (reason, audited) |
| PUT | `/settings/integrations/external/{kind}` | saveExternalIntegration | Enable and configure one external integration (reason, audited) |
| GET | `/settings/integrations/external/{kind}/sync/links` | listExternalSyncLinks | The sync links of one integration |
| POST | `/settings/integrations/external/{kind}/sync/links` | saveExternalSyncLink | Link a local entity to an external one (reason, audited) |
| POST | `/settings/integrations/external/{kind}/sync/links/{link_id}/push` | pushExternalSyncLink | Push one linked entity out now (reason, audited) |
| GET | `/settings/integrations/github/repos` | getGithubRepos | The GitHub repositories that may post webhooks, with link counts |
| POST | `/settings/integrations/github/repos` | saveGithubRepo | Create or update a GitHub repository (rotates the webhook secret; reason, audited) |
| DELETE | `/settings/integrations/github/repos/{repo_id}` | deleteGithubRepo | Delete a GitHub repository (reason, audited; refused while PR links exist) |
| GET | `/settings/integrations/inbound` | getInbound | Inbound sources, keys and today counts (0.15.4084) |
| POST | `/settings/integrations/inbound/files/{id}/attach` | attachInboundFile | Attach a held file to a document slot of its record |
| POST | `/settings/integrations/inbound/files/{id}/discard` | discardInboundFile | Discard a held file |
| POST | `/settings/integrations/inbound/keys/{keyId}/revoke` | revokeInboundKey | Revoke a signing key (a source left without a key is switched off) |
| POST | `/settings/integrations/inbound/proposals/{id}/decide` | decideInboundProposal | Apply or decline one staged change |
| POST | `/settings/integrations/inbound/requests/{id}/retry` | retryInboundRequest | Retry a failed request by hand |
| POST | `/settings/integrations/inbound/sources` | createInboundSource | Add an inbound source (off and in dry run) |
| PUT | `/settings/integrations/inbound/sources/{id}` | updateInboundSource | Change an inbound source (If-Match is the rev) |
| POST | `/settings/integrations/inbound/sources/{id}/archive` | archiveInboundSource | Archive a source (hidden, never deleted, switched off) |
| GET | `/settings/integrations/inbound/sources/{id}/files` | listInboundFiles | The files held for a source (latest 100, never the bytes) |
| POST | `/settings/integrations/inbound/sources/{id}/keys` | addInboundKey | Create a signing key (the secret is shown once) |
| POST | `/settings/integrations/inbound/sources/{id}/mode` | setInboundSourceMode | How a source treats a push: open a draft or stage a change |
| POST | `/settings/integrations/inbound/sources/{id}/preview` | previewInboundSource | Test button: map a sample body, write nothing |
| GET | `/settings/integrations/inbound/sources/{id}/proposals` | listInboundProposals | The staged changes of a source (latest 100) |
| PUT | `/settings/integrations/inbound/sources/{id}/pull` | saveInboundPull | Set or clear the scheduled pull of a source (off until a URL is set) |
| GET | `/settings/integrations/inbound/sources/{id}/requests` | listInboundRequests | The request log of a source (accepted and rejected, latest 100) |
| GET | `/settings/integrations/outbound` | getOutbound | Outbound notifications, the switch and the destinations (0.15.475) |
| GET | `/settings/integrations/outbound/channels` | getOutboundChannels | The messenger channels with their counts (0.15.4038) |
| POST | `/settings/integrations/outbound/channels/custom` | addCustomOutboundChannel | Add an admin-defined channel (created off, secret write-only) |
| PUT | `/settings/integrations/outbound/channels/{key}` | saveOutboundChannel | Save one channel (reason, audited, key write-only) |
| GET | `/settings/integrations/outbound/deliveries` | listOutboundDeliveries | The latest 100 deliveries (the log) |
| POST | `/settings/integrations/outbound/deliveries/{id}/requeue` | requeueOutboundDelivery | Put a dead delivery back in the queue |
| POST | `/settings/integrations/outbound/destinations` | createOutboundDestination | Add a destination (reason, audited) |
| PUT | `/settings/integrations/outbound/destinations/{id}` | updateOutboundDestination | Change a destination (reason, audited) |
| POST | `/settings/integrations/outbound/destinations/{id}/archive` | archiveOutboundDestination | Archive a destination (hidden, never deleted) |
| POST | `/settings/integrations/outbound/destinations/{id}/test` | testOutboundDestination | Queue one test message to a destination of a messenger channel |
| PUT | `/settings/integrations/outbound/enabled` | setOutboundEnabled | Turn outbound sending on or off (reason, If-Match, audited) |
| GET | `/settings/issue-task-map` | listIssueTaskMap | Task code to issue category and blocker reason (editable map) |
| PUT | `/settings/issue-task-map/{task_code}` | saveIssueTaskMap | Set the issue category and blocker reason of a task code |
| GET | `/settings/job-registry` | getJobRegistry | The scheduler registry (0.15.1097) |
| PUT | `/settings/job-registry` | setJobRegistry | Switch a scheduled job on or off (System Admin, reason, If-Match, audited) |
| GET | `/settings/kanban-wip` | getKanbanWip | The WIP limits of the sites board (kanban.wip_limits) |
| PUT | `/settings/kanban-wip` | setKanbanWip | Change the WIP limits of the sites board (reason, If-Match, audited) |
| GET | `/settings/knowledge-base` | getKnowledgeBaseSettings | The Knowledge Base switch and Help button |
| PUT | `/settings/knowledge-base` | setKnowledgeBaseSettings | Turn the Knowledge Base on or off (reason, If-Match, audited) |
| GET | `/settings/knowledge-governance` | getKnowledgeGovernanceSettings | The stored knowledge-governance settings |
| PUT | `/settings/knowledge-governance` | setKnowledgeGovernanceSettings | Save the knowledge-governance settings (reason, If-Match, audited) |
| GET | `/settings/library-archive` | getLibraryArchiveSetting | Settings > Documents > Archive (visible cards and their order, default columns, bulk zip limit) |
| PUT | `/settings/library-archive` | setLibraryArchiveSetting | Set the Archive cards, default columns and zip limit |
| GET | `/settings/link-fills` | getLinkFills | The fill rules of the register links, with the declared links and the fields to pick from |
| PUT | `/settings/link-fills` | setLinkFills | Save link fill rules (reason, If-Match, audited) |
| GET | `/settings/link-triggers` | getLinkTriggers | The link triggers and the declared links with their copyable fields (0.15.488) |
| POST | `/settings/link-triggers` | createLinkTrigger | Declare a link trigger (0.15.488) |
| PUT | `/settings/link-triggers/{trigger_id}` | updateLinkTrigger | Change or switch a link trigger (0.15.488) |
| POST | `/settings/link-triggers/{trigger_id}/preview` | previewLinkTrigger | Dry run of a link trigger (0.15.488) |
| PATCH | `/settings/link-types/{code}` | patchLinkType | Edit the name, active flag or order of a link type (reason, If-Match, audited) |
| GET | `/settings/log-legal-hold` | getLogLegalHold | Legal hold on log purge (off by default) |
| PUT | `/settings/log-legal-hold` | setLogLegalHold | Set or release the legal hold (reason, If-Match, audited; release needs step-up) (step-up) |
| GET | `/settings/log-retention` | getLogRetention | Retention of the System Log, the security log and the Audit Log |
| PUT | `/settings/log-retention` | setLogRetention | Set the retention days of the System Log, the security log and the Audit Log (step-up) |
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
| GET | `/settings/meeting-carry-over` | getMeetingCarryOver | The switch for carrying open meeting actions (0.15.6021) |
| PUT | `/settings/meeting-carry-over` | setMeetingCarryOver | Switch the carry-over of open meeting actions on or off (reason, If-Match, audited) |
| GET | `/settings/meetings-features` | getMeetingsFeaturesSettings | The meetings switches (Settings > Connect > Meetings) |
| PUT | `/settings/meetings-features` | setMeetingsFeaturesSettings | Change the meetings switches |
| GET | `/settings/messaging-features` | getMessagingFeaturesSettings | Settings > Connect - the messaging options |
| PUT | `/settings/messaging-features` | setMessagingFeaturesSettings | Settings > Connect - change the messaging options |
| GET | `/settings/messaging-reactions` | getMessagingReactionsSettings | The reactions switches (Settings > Connect > Reactions) |
| PUT | `/settings/messaging-reactions` | setMessagingReactionsSettings | Change the reactions switches |
| GET | `/settings/multi-project` | getMultiProjectSettings | Full Multi Project settings |
| PUT | `/settings/multi-project` | setMultiProjectSettings | Save the full Multi Project settings (admin.settings, reason, If-Match, audited) |
| GET | `/settings/nav-layout` | getNavLayout | The shared layout of the side menu |
| PUT | `/settings/nav-layout` | setNavLayout | Save the layout of the side menu, or return to the default (reason, If-Match, audited) |
| GET | `/settings/new-device-code` | getNewDeviceCode | The new-device email code setting (System Admin only) (0.15.192) |
| PUT | `/settings/new-device-code` | setNewDeviceCode | Turn the new-device email code on or off (System Admin, reason, step-up, If-Match, audited) (0.15.192) (step-up) |
| POST | `/settings/new-device-code/bypass` | bypassNewDeviceCode | Let one account sign in once from any browser without the code (System Admin, reason, step-up, audited) (0.15.192) (step-up) |
| GET | `/settings/notification-intelligence` | getNotificationIntelligence | Notification intelligence settings and scored inbox (0.15.11730) |
| PUT | `/settings/notification-intelligence` | setNotificationIntelligence | Set notification intelligence (reason, step-up, If-Match, audited) (0.15.11730) (step-up) |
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
| GET | `/settings/pmo` | getPmoSettings | The PMO settings document (0.15.9643) |
| PUT | `/settings/pmo` | setPmoSettings | Save the PMO settings document (reason, If-Match, audited, versioned) |
| GET | `/settings/pmo-allocation` | getPmoAllocationSettings | The PMO allocation settings (0.15.9669) |
| PUT | `/settings/pmo-allocation` | setPmoAllocationSettings | Set the PMO allocation settings (reason, step-up, If-Match, audited) (0.15.9669) (step-up) |
| GET | `/settings/pmo-business-case` | getPmoBusinessCaseSettings | The business-case, value-economics, leakage and PIR settings (11624) |
| PUT | `/settings/pmo-business-case` | savePmoBusinessCaseSettings | Save the business-case settings (step-up, reason, If-Match, audited) (step-up) |
| GET | `/settings/pmo-demand` | getPmoDemandSettings | The PMO demand intake and scoring settings (PMO-02) |
| PUT | `/settings/pmo-demand` | savePmoDemandSettings | Save the PMO demand settings (step-up, reason, If-Match, audited) (step-up) |
| GET | `/settings/pmo-exports` | getPmoExportSettings | The PMO export formats and rules (0.15.9630) |
| PUT | `/settings/pmo-exports` | setPmoExportSettings | Change the PMO export formats and rules (reason, If-Match, audited) |
| GET | `/settings/pmo-features` | getPmoFeaturesSettings | The PMO features settings document (0.15.9690) |
| PUT | `/settings/pmo-features` | savePmoFeaturesSettings | Save the PMO features settings document (admin.settings, reason, If-Match, audited) |
| GET | `/settings/pmo-finance` | getPmoFinanceSettings | The PMO finance settings (0.15.9613) |
| PUT | `/settings/pmo-finance` | setPmoFinanceSettings | Save the PMO finance settings (reason, If-Match, audited) |
| GET | `/settings/pmo-path` | getPmoPathSettings | The PMO path settings (0.15.9677). |
| PUT | `/settings/pmo-path` | savePmoPathSettings | Save the PMO path settings (0.15.9677). |
| GET | `/settings/pmo-type` | getPmoType | The PMO type setting (PMO-13, decision PMO-D01) |
| PUT | `/settings/pmo-type` | savePmoType | Switch the PMO type (PMO-13, decision PMO-D01) |
| GET | `/settings/pmo-workforce` | getPmoWorkforceSettings | The workforce planning settings and plan (0.15.11621) |
| PUT | `/settings/pmo-workforce` | setPmoWorkforceSettings | Set the workforce planning settings (reason, step-up, If-Match, audited) (0.15.11621) (step-up) |
| GET | `/settings/rag-thresholds` | getRagThresholds | The shared red/amber/green thresholds (ENG-19, 0.15.4918) |
| PUT | `/settings/rag-thresholds` | setRagThresholds | Save the shared thresholds (reason, If-Match, audited) |
| GET | `/settings/ready-notify` | getReadyNotify | Who is told when an approved record lets the next register start (0.15.4997) |
| PUT | `/settings/ready-notify` | setReadyNotify | Save the ready-notice rules (reason, If-Match, audited) |
| GET | `/settings/register-link-derive` | getLinkDerive | The auto-fill rules of the register links (0.15.8020) |
| PUT | `/settings/register-link-derive` | setLinkDerive | Save the auto-fill rules of the register links (0.15.8020) |
| GET | `/settings/register-links` | listRegisterLinkCatalogue | The catalogue of the links between registers |
| PUT | `/settings/register-links` | saveRegisterLinkCatalogue | Save the catalogue (the whole list) |
| GET | `/settings/register-links/check` | checkRegisterLinkData | What the existing records would do under Enforce (0.15.4081) |
| GET | `/settings/register-rules` | listRegisterRules | The editable rules of the registers and their values |
| PUT | `/settings/register-rules/{register_key}` | setRegisterRules | Change rules of one register |
| GET | `/settings/register-state` | listRegisterStates | Every register with its enabled and locked state (disabled registers included) |
| PUT | `/settings/register-state/{register_key}` | setRegisterState | Enable, disable and lock or unlock a whole register |
| GET | `/settings/registry` | getSettingsRegistry | The settings registry (0.15.1097, extended by 0.15.9639) |
| POST | `/settings/registry` | registerSettingsKey | Register one settings key (0.15.9639) |
| GET | `/settings/registry/completeness` | getSettingsRegistryCompleteness | The settings registry completeness check (0.15.9639) |
| PUT | `/settings/registry/{key}` | setSettingsRegistryEntry | Change one settings registry entry (0.15.9639) |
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
| GET | `/settings/sla-e2e-bounds` | getSlaE2eBounds | The three fixed end-to-end CW bounds E2E-B1 / B2 / B3 (D40) |
| PUT | `/settings/sla-e2e-bounds` | setSlaE2eBounds | Save the three end-to-end CW bounds (step-up, reason, If-Match, audited) (step-up) |
| GET | `/settings/sla-master-columns` | listSlaMasterColumns | The 45 SLA sheet columns D:AV and PMO/PMIS task of each (Q14) |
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
| GET | `/ui/public/client-branding` | getPublicClientBranding | Public client branding for the sign-in page (no session) |
| GET | `/ui/public/identity` | getUiPublicIdentity | Which public pages show the logo (no session) (0.15.232) |
| GET | `/ui/public/logo/{purpose}` | getUiPublicLogo | The logo image for the sign-in pages or the tab icon (no session) (0.15.232) |
| GET | `/ui/public/manifest` | getUiPublicManifest | The web app manifest with the product name (no session) (0.15.920) |
| GET | `/ui/public/product-name` | getUiPublicProductName | The product name (no session) (0.15.920) |
| GET | `/ui/public/system-footer` | getPublicSystemFooter | Public standard system footer (no session) |
| POST | `/vendor-sla/assess` | assessVendorSla | Assess vendor SLA penalties/deductions (GAP2-07) |
| POST | `/vendor-sla/rules` | saveVendorSlaRule | Save a contractor/vendor SLA rule (GAP2-07) |
| GET | `/vendor-sla/scorecards` | listVendorScorecards | List vendor scorecards (GAP2-07) |
| POST | `/vendor-sla/scorecards/generate` | generateVendorScorecard | Generate a periodic vendor scorecard (GAP2-07) |

## sites

| Method | Path | Operation | Summary |
|---|---|---|---|
| GET | `/boards/sites` | getSitesBoard | Sites board by milestone (read only) |
| GET | `/boards/tasks` | getTasksBoard | Tasks board by approval state (read only) |
| GET | `/field-forms/{id}/photos/{key}` | getFieldFormPhoto | The photo of one check item of a filled field form (0.15.1507) |
| GET | `/field-forms/{id}/qc` | getFieldFormQc | The KCP/Smart QC control points of a filled field form (ISDP-05, 0.15.1510) |
| POST | `/field-forms/{id}/qc-ai-draft` | draftFieldFormQcAi | AI/Ask draft summary of the control points (ISDP-05, 0.15.1510) |
| POST | `/field-forms/{id}/qc-decision` | decideFieldFormQcPoint | Approve, reject or send back for rework one KCP/Smart QC control point (ISDP-05, 0.15.1510) |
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
| GET | `/sites/{site_id}/field-forms/qc-report` | getFieldFormQcReport | Live KCP/Smart QC aggregate for a site (ISDP-05, 0.15.1510) |
| GET | `/sites/{site_id}/gate-events` | listSiteGateEvents | The history of the site's gates, newest first (Q9) |
| POST | `/sites/{site_id}/scope-exceptions` | approveScopeException | Approve a scope exception that enables a task the scenario makes N/A (step-up, reason, audited) (step-up) |
| POST | `/sites/{site_id}/scope-exceptions/{exception_id}/revoke` | revokeScopeException | Revoke a scope exception (step-up, reason, audited; never deleted) (step-up) |
| GET | `/sites/{site_id}/sla-e2e` | getSiteSlaE2e | The end-to-end CW evaluation of the site (D40) |
| GET | `/sites/{site_id}/tasks` | listSiteTasks | Task grid of a site, grouped by stage (site's workflow version) |
| PUT | `/sites/{site_id}/workflow-locks` | setSiteWorkflowLocks | Switch the workflow locks of one site (0.15.4) |

## staff-registry

| Method | Path | Operation | Summary |
|---|---|---|---|
| GET | `/staff-registry` | listStaffRegistry | List and search the staff registry (admin view, full rows) |
| POST | `/staff-registry` | createStaffMember | Add a staff member (admin or delegate) (step-up) |
| POST | `/staff-registry/bulk-deactivate` | bulkDeactivateStaff | Deactivate selected rows (admin only, one step-up) (step-up) |
| POST | `/staff-registry/import` | importStaffRegistry | Upload the TPL-STAFF template (preview, then apply) (step-up) |
| GET | `/staff-registry/import/template` | downloadStaffTemplate | Download the issued TPL-STAFF template (admin only) |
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
| GET | `/pmo-finance/cost-classes` | listPmoCostClasses | The CapEx/OpEx class of every budget line (0.15.9613) |
| POST | `/pmo-finance/cost-classes` | setPmoCostClass | Set the CapEx/OpEx class of one budget line (reason, audited) |
| GET | `/pmo-finance/funding` | listPmoFunding | The external funding sources with their totals (0.15.9613) |
| POST | `/pmo-finance/funding` | createPmoFunding | Record an external funding source (reason, audited) |
| PUT | `/pmo-finance/funding/{id}` | updatePmoFunding | Close or reopen a funding source, or change its notes (reason, audited) |
| POST | `/pmo-finance/funding/{id}/disbursements` | addPmoDisbursement | Record money received against a funding source (reason, audited) |
| GET | `/pmo-finance/fx-rates` | listPmoFxRates | The FX rates, newest first (0.15.9613) |
| POST | `/pmo-finance/fx-rates` | upsertPmoFxRate | Add or replace the rate of one pair on one day (reason, audited) |
| GET | `/pmo-finance/ledger` | listPmoLedger | The ledger entries with their derived match status (0.15.9613) |
| POST | `/pmo-finance/ledger/entries` | addPmoLedgerEntry | Add a ledger entry (reason, audited) |
| POST | `/pmo-finance/ledger/entries/{entryId}/matches` | matchPmoLedgerEntry | Match a ledger entry to an invoice (reason, audited) |
| POST | `/pmo-finance/ledger/matches/{matchId}/unmatch` | unmatchPmoLedgerMatch | Remove a ledger match (reason, audited) |
| GET | `/pmo-finance/ledger/reconciliation` | getPmoLedgerReconciliation | The ledger reconciliation as of a date (0.15.9613) |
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

## voice

| Method | Path | Operation | Summary |
|---|---|---|---|
| POST | `/admin/voice-notes/purge` | purgeVoiceNotes | Remove the notes older than the retention (admin run) |
| GET | `/voice-notes` | listVoiceNotes | The voice notes of a site, a task or a snag |
| POST | `/voice-notes` | addVoiceNote | Add a voice note |
| GET | `/voice-notes/config` | getVoiceConfig | The voice notes setting |
| PUT | `/voice-notes/config` | setVoiceConfig | Change the voice notes setting (audited, reason required) |
| GET | `/voice-notes/{id}/audio` | getVoiceNoteAudio | The audio of a note |
| PUT | `/voice-notes/{id}/transcript` | setVoiceNoteTranscript | Type or clear the transcript of a note |
| POST | `/voice-notes/{id}/withdraw` | withdrawVoiceNote | Withdraw a note (hide it) |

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
| GET | `/workflow/versions/{version}/milestone-weights` | getMilestoneWeights | Weight of every milestone of a workflow version (display only) |
| PATCH | `/workflow/versions/{version}/milestones/{code}` | updateMilestoneLight | Light change to a milestone (names, custom fields, counts in Project Status); applies at once (step-up) |
| PUT | `/workflow/versions/{version}/milestones/{code}/task-order` | reorderMilestoneTasks | Reorder the tasks of one milestone (step-up) |
| PUT | `/workflow/versions/{version}/milestones/{milestone}/weight` | putMilestoneWeight | Counts in weight, weight value and weight group of a milestone (draft, display only) |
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
