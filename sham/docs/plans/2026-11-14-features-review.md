# Review of the Workspace proposals against the current code

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../archive/status-snapshots-2026-12-18.md); read the code and `sham/HANDOVER.md` for current behavior.

Date: 2026-11-14
Reference: branch main at 4e4aa39 (PR #131 merged)
Input: the proposed-features decision file (11 November 2026)
Review scope: 66 items (A1 to A17, B1 to B13, C1 to C11, D1 to D11) and 14 dependency rules (DR1 to DR14), and questions Q1 to Q4. The review is read-only on the code, and no change was made outside this file.

Judgement method: if the essential part of an item exists and nothing explicit in the item is missing, the judgement is "present". If an explicit part of the item is missing, the judgement follows what the missing part requires, and what exists is stated in the status column. Names in the tables are paths inside the sham/ folder.

## 1) Count summary

| Judgement | Count | Items |
| --- | --- | --- |
| Present | 3 | A11, B4, DR11 |
| In progress | 0 | No item among the 66 directly matches an existing branch (see the branch note below) |
| Implementable now | 23 | A1, A2, A4, A7, A9, A13, A14, A16, B1, B3, B7, B8, B9, B11, C1, C4, C5, C8, D5, D9, DR7, DR13, DR14 |
| Implementable with conditions | 31 | A3, A5, A8, A10, A12, A15, B2, B6, B10, C2, C3, C6, C7, C9, C10, C11, D1, D2, D4, D6, D7, D11, DR1, DR2, DR3, DR4, DR6, DR8, DR9, DR10, DR12 |
| Deferred | 6 | A6, A17, B5, B12, B13, D8 |
| Rejected | 3 | D3, D10, DR5 |

Branch note (what is established in git):
- agent/grid-ui (on origin): one WIP commit, unverified, modifying TableKit, tablePrefs, Sites, and Register, and adding automatic column width. It does not directly match any of the 66 items.
- agent/register-columns-admin (on origin): commits a269e10, 8f37325, and 65ef251, containing migration 0095 and a SQL draft, and it is the likely basis for PR #132. Template tolerance does not exist in main (templates/import.service.ts:225 rejects the old version). It does not directly match any item.
- agent/docs-hub and agent/wf-gaps: local only, carrying no commit after main, and not present on origin. I therefore do not count them as established in-progress work.
- agent/admin-features-plan: plan documents only.
- generated-forms: the contract exists in contracts/openapi.yaml (line 9483 onward), and there is no implementation of it in apps/api/src.

## 2) Start now (top 8, lowest risk and highest value first)

1. B1 "Whose court is the ball in" column with duration (S): the fields and the column exist, and the duration is calculated read-only from level_opened_at for the current level.
2. B8 Progress trend from snapshots (S): project snapshots exist in project-status.service.ts (the snapshots function), and the chart is read-only and needs no new table.
3. A7 Saved views: "view changed" indicator and undo (S): saving, sharing, and ownership exist, and the missing part is interface only.
4. B3 QR code for the site (S): the code carries only the site identifier and opens the page after sign-in and permission checking.
5. C5 Periodic questions in the weekly status (S): the status_updates table exists, and the questions are optional and stored with the answer.
6. C1 Subscription to a saved view, notification only (S): the follow pattern exists and is listed in phase 8 of the interface plan (X9), so it is brought forward if the owner wants this item brought forward.
7. D5 Publish-quality check (M): starts with read-only warnings (orphan tasks, excess links, delay above the limit), and cycles are rejected as they are today.
8. A1 Two-level sorting (M): single sorting exists on the server for sites only, and there is no sorting element in the tables. Coordinate with agent/grid-ui because it modifies TableKit.

## 3) Tables

### A) Search, views, and tables

| # | Item | Status in the code | Judgement | Reason or condition | Size |
| --- | --- | --- | --- | --- | --- |
| A1 | Two-level column sorting | Single sorting for sites from the SORTS list (sites/sites.service.ts:23), and no sorting element in the tables | Implementable now | Support a sort list in the API for sites and registers, and coordinate with grid-ui | M |
| A2 | Row grouping with a count per group | Not present (Workload has time grouping only) | Implementable now | Read-only, and the server calculates the count within the region and permission scope | M |
| A3 | Totals below numeric columns | Not present | Implementable with conditions | Calculated on permitted rows only, and advance amounts remain for the categories specified in owner-answers-2026-11-04.md and in dinars only | S |
| A4 | Global search across sites, registers, and people | Site search by code, name, and owner identifier exists (sites/sites.service.ts:241), and Ctrl+K is for navigation only | Implementable now | Results grouped by type, respecting region and permission, with phone and email shown per the registry settings | M |
| A5 | AND/OR filter builder | Quick filters and active chips only (QuickFilter and ActiveChips) | Implementable with conditions | Filterable fields are restricted by field permission and region (Q117 for shared views), and read-only | M |
| A6 | Text query syntax in the style of JQL | Not present | Deferred | A repeat of A5 with more complex parsing, so we start with A5 | L |
| A7 | Shared saved views with a "view changed" indicator and undo | Present: ownership, sharing, ownership transfer, and the "mine" and "shared" lists (api/src/views/saved-views.service.ts, web/src/components/SavedViews.tsx). Not present: the indicator and undo | Implementable now | The missing part is interface only and does not change sharing permission | S |
| A8 | Palette commands, keyboard shortcuts, and a help sheet | Ctrl+K exists for page navigation only (components/Shell.tsx:50 and CommandPalette.tsx). No action shortcuts and no help sheet | Implementable with conditions | Actions pass through the same gates, approval requires step-up, and no shortcut acts on a locked row | S |
| A9 | Quick row preview with the Space key | Not present | Implementable now | A read-only drawer | S |
| A10 | Direct in-cell editing for simple fields | Not present in TableKit or TaskGrid | Implementable with conditions | Simple fields only, every change passes through L1 then L2, and administrative date editing goes through the administrative path alone | M |
| A11 | Conditional formatting for lateness and approaching SLA | Present: the SLA column and the "late" filter (components/TaskGrid.tsx:30), and the status colour comes from the server (workflow/task-view.service.ts) | Present | A general user formatting rule comes with A5 | Not needed |
| A12 | Board for tasks by approval status | Not present | Implementable with conditions | Dragging opens the existing action and does not execute it, and the WIP limit is a warning only | M |
| A13 | Board for sites by milestone (read-only) | Not present | Implementable now | No dragging, because the milestone is derived from approved tasks | M |
| A14 | Read-only Calendar (planned On-Air, SLA, DLP, PAC and FAC) | Not present. The calendar module concerns the work calendar and holidays only (calendar/calendar.service.ts) | Implementable now | Reads the calculated dates, with no writing | M |
| A15 | Mobile cards in "My Work" and approvals | No responsive list display | Implementable with conditions | Responsive web display only, because the separate app is within the mobile plan (owner-answers-2026-11-04.md) | S |
| A16 | Customisable dashboard (hiding cards) | Not present | Implementable now | A personal hiding preference only; it changes neither the numbers nor permission | S |
| A17 | Gallery view of sites with photos | No representative site photo. Photos exist as QC attachments and documents | Deferred | Needs the representative photo defined, plus EXIF and privacy rules | M |

### B) Field, reports, and analytics

| # | Item | Status in the code | Judgement | Reason or condition | Size |
| --- | --- | --- | --- | --- | --- |
| B1 | "Whose court is the ball in" column with duration | The fields exist (ball_in_court_* in schema.prisma) and the column is in TaskGrid, and the duration is not shown | Implementable now | Duration = today minus level_opened_at for the current level, read-only | S |
| B2 | Contractor performance cards | Contractor rules exist (contractors/contractors.service.ts, contractor_rules_json), with no performance card | Implementable with conditions | Read-only with no automatic penalty, and time comes from notes and purchase requests | M |
| B3 | A QR code for each site opening its card | Not present (the existing QR code is for the authenticator app only) | Implementable now | The code carries only the site identifier and passes through sign-in and permission | S |
| B4 | Adding a quick note with a photo | Present: creating the note, uploading its photos, and submitting it (qc/snags.controller.ts) | Present | I did not verify the form length on mobile, and the EXIF rules stay as they are | Not needed |
| B5 | Offline drafts | No Service Worker and no IndexedDB on the web | Deferred | Covered by the mobile-app plan, and the server verifies on submission as the file says | L |
| B6 | Panel of items linked to the site | Links specific to certain registers (such as Optical Fiber PRs in components/P4cPanels.tsx), with no unified panel | Implementable with conditions | Read-only, and no pinning on charts (rejected in the file) | M |
| B7 | Time in status and cycle time | Present: time in status (insights.service.ts: taskTimeInState and timeInStateReport). Cycle time is not present | Implementable now | Cycle time from first submission to approval, read-only | S |
| B8 | Progress trend and S-curve from snapshots | Snapshots exist (dashboard/project-status.service.ts: snapshots, containing planned and actual progress), and there is no trend chart in Dashboard.tsx | Implementable now | A chart from the existing snapshots with no new table, read-only | S |
| B9 | Command-room screen | Not present | Implementable now | Reads the existing dashboard and respects the region scope, with no writing | M |
| B10 | Map layers (late, milestone, fiber routes) | SiteMap.tsx has no layers, and there is no geometric data for fiber routes | Implementable with conditions | Status and milestone layers now; fiber routes wait for data that does not exist | M |
| B11 | Regional summary (progress, late, blocked) | The region filter in the dashboard exists, and I did not verify a table per region | Implementable now | One row per region from the existing project-status data, read-only | S |
| B12 | Daily site log | Not present | Deferred | A new register needs a matrix row and an owner decision | L |
| B13 | Commenting on a point inside a photo or PDF | Not present | Deferred | Needs a document viewer with coordinates and comments, and is not necessary before the core items | L |

### C) Notifications, collaboration, and administration

| # | Item | Status in the code | Judgement | Reason or condition | Size |
| --- | --- | --- | --- | --- | --- |
| C1 | Subscription to a saved view (notification only) | Follow exists for sites and register records (api/src/follow, mentioned in migration 0031), and there is no view subscription | Implementable now | It is X9 in phase 8 of the interface plan, and notification only | S |
| C2 | Alert-only rules | Reminder and escalation thresholds exist in the notification policy, and there are no per-user rules | Implementable with conditions | It is X10 in phase 8; it changes no status, owner, or date | M |
| C3 | Intake triage (Triage) in the Issue Log | Not present | Implementable with conditions | It is X12 in phase 8; suggestion only and no automatic assignment | M |
| C4 | Personal daily digest | The digest_hour field is stored in the notification policy, and I found no code that sends a digest (the daily job in jobs.service.ts applies SLA versions and holiday reminders only) | Implementable now | A new build, not an extension of an existing summary, respecting settings and delivery channels | M |
| C5 | Periodic questions for leads in the weekly status | The status_updates table exists (migration 0031), with no questions in it | Implementable now | Optional questions stored with the answer | S |
| C6 | Personal notification settings | The type/channel/role matrix exists for the admin (settings/Notifications.tsx), with no personal preferences | Implementable with conditions | Mandatory types stay mandatory, and security types are admin-only | S |
| C7 | Personal reminder and checklist inside the task | Not present (no reminder table and no checklist) | Implementable with conditions | They are X8 and X13 in phase 8; the checklist is not an approval condition and does not change the task definition | M |
| C8 | Grouped settings with search and a warning when leaving edits | The leave warning exists in the task drawer and register drawer (useReportDirty and dirty) | Implementable now | Generalise it to the settings screens, and add search with it | S |
| C9 | Deleting a list value with redirection and a trial | Not present (no redirection in settings/Lists) | Implementable with conditions | The owner-answers-2026-11-04.md rule forbids hard-deleting what data references, so the correct approach is deactivation with optional redirection, with preview, reason, and audit | M |
| C10 | Custom fields by task type or scenario | Fields have applies_to only (for new tasks only or for all), with no condition by type or scenario | Implementable with conditions | The condition does not change the fields required in gates or the Master export, and hiding replaces deletion | M |
| C11 | Admin-defined derived fields (rollup) | Not present | Implementable with conditions | Read-only, and they do not enter milestone or gate calculation or Project Status weights | M |

### D) Scheduling and dependencies

| # | Item | Status in the code | Judgement | Reason or condition | Size |
| --- | --- | --- | --- | --- | --- |
| D1 | Dependency types FS, SS, FF, and SF | task_predecessors has only two identifiers (migration 0001), with no type and no lag, and all links are FS | Implementable with conditions | Needs a migration and a lock per type (wf_unlock_successors and swl_blocker work on FS only), and waits for agent/wf-gaps to finish because it modifies the editor | L |
| D2 | Lag in working days | Not present | Implementable with conditions | Follows D1, and uses the existing work calendar and holidays with recalculation | M |
| D3 | Lead | Not present | Rejected | It breaks the gate and allows starting before the predecessor is approved | Not needed |
| D4 | Binding mode or planning-only mode | Not present, and all links are binding (swl_blocker in migration 0085) | Implementable with conditions | The default is binding, and it changes no existing link | S |
| D5 | Logic-quality check at publish | Partially present: cycle rejection in the editor (migration 0094, wfe_insert_plan) | Implementable now | Read-only warnings (tasks with no predecessor or successor, lag above the limit), and a cycle remains a rejection | M |
| D6 | An "out of sequence" warning instead of rejection for historical upload | Open sites accept dates in any order with a lock_bypassed flag (migration 0085), and locked sites keep the row pending because of predecessor_open | Implementable with conditions | Follows DR12, and unifying the behaviour needs a decision | M |
| D7 | The driving task for each milestone | insights shows what the task is waiting for (blockedBy), and does not show the driving task for the milestone | Implementable with conditions | Read-only, and the estimate does not enter KPIs or an approval condition | M |
| D8 | Critical path with float | Not present, with no task durations and no milestone target dates | Deferred | Needs durations for every task and target dates, and that is an owner decision | L |
| D9 | Read-only Gantt with a baseline | baseline_date exists in task_instances, and there is no Gantt display | Implementable now | The baseline exists and the display is read-only, so the deferral reason in the file does not hold (see section 5) | M |
| D10 | "Do not start before" date constraints | Not present | Rejected | They compete with SLA and gates in determining dates | Not needed |
| D11 | Unsaved "what if" simulation | Read previews exist: admin_wf_task_insert_preview and migration preview | Implementable with conditions | On the server with no writing, in the existing preview pattern, changing no real dates | M |

### E) The 14 dependency rules

| # | Rule | Status in the code | Judgement | Reason or condition | Size |
| --- | --- | --- | --- | --- | --- |
| DR1 | Every link carries predecessor, successor, type, lag, and mode | The link carries only two identifiers, and binding FS mode with zero lag is implicit | Implementable with conditions | A migration with defaults FS, zero, and binding, so no existing date changes | M |
| DR2 | Finish = L2, and start = Q1 | Finish exists (approved status and approved_date), and start is undefined | Implementable with conditions | Finish is ready; start waits for Q1 and is required for SS and SF only | S |
| DR3 | Locks by type | FS lock only (wf_unlock_successors in migration 0018, and swl_blocker in 0085) | Implementable with conditions | Every other type is a new lock, implemented after D1 | L |
| DR4 | Lag in working days, recalculated with holidays | The work calendar, holidays, and recalculation exist in SLA, and lag does not exist | Implementable with conditions | Follows D2 | M |
| DR5 | Preventing lead | Not present | Rejected | Same as D3 | Not needed |
| DR6 | SLA does not change, and a "readiness date" option for the admin | SLA rules have start_ref (values such as entry, actual_date, rfi, and approved in the migrations), and the readiness option does not exist | Implementable with conditions | The default is unchanged, and the option is for the admin and is recorded in the SLA version | M |
| DR7 | Across milestones inside the site, rejecting reverse order and rejecting MOB links | Cycle rejection exists (0094), and I found no milestone-order check and no MOB exception in links (the exception exists in swl_task_eligible for the lock only) | Implementable now | An additional publish check added to D5 | M |
| DR8 | N/A and skipping satisfy approval | Present in wf_unlock_successors (na and skipped). I did not verify that Expansion and Hot Swap scenarios convert tasks to N/A automatically | Implementable with conditions | Test the scenarios before implementation | S |
| DR9 | Calculations, gates, weights, the two approval levels, and export are unaffected | An acceptance constraint, not a feature. Gate conditions reference tasks, so they are affected if changed | Implementable with conditions | Acceptance test: Master export and milestone dates match 100 percent before publishing | S |
| DR10 | Publishing as a new version with step-up, and non-FS links apply to new sites or after the parallel month | Publishing as a version with written confirmation exists (migration 0090), and the structural freeze is lifted by setting workflow.structural_freeze to null | Implementable with conditions | Add the comparison tag "caused by a dependency change" | M |
| DR11 | Open sites are not migrated automatically | Present: preview then migration, with no silent version change (owner-answers-2026-11-04.md and migration 0094) | Present | Not needed | Not needed |
| DR12 | Out-of-sequence historical upload is saved and tagged, not rejected | Open sites do that (lock_bypassed, 0085), and locked sites keep the row pending | Implementable with conditions | Needs a decision to unify behaviour across sites | M |
| DR13 | Quality check before publishing | Cycles only; the other checks do not exist | Implementable now | Same as D5 | M |
| DR14 | Showing the lock reason with predecessor and gate | Present: lock_reasons with the unapproved predecessor, the gate, and notes (workflow/task-view.service.ts, lines 356 to 412), and the working-day period does not exist | Implementable now | The period waits for DR4, and the basic text exists; the part available now is size S | S |

## 4) Answers to Q1 to Q4

### Q1: What is a task's "start" in Project?

Fields present in the TaskInstance model (apps/api/prisma/schema.prisma):
- actual_start: the work-start date entered by the team (a date).
- actual_date: the entered completion date (a date).
- submitted_date and approved_date: the submission and approval dates (dates without time).
- path_frozen_at (timestamptz): set at first submission in wf_complete (migration 0016, item B7). This is the time of the first real submission.
- level_opened_at (timestamptz): the time the current level opened.
- sla_start_date: the SLA counter start date per the task rule.

Recommendation: we add no new start event. FS links (the default) need only the finish event. Start is required for SS and SF only, and then actual_start is used if present, with path_frozen_at as a fallback, because it is a system marker, not a work date. This makes Q1 deferred until SS or SF is requested.

### Q2: Does lag start from the entered date or from the moment of approval?

The two existing fields: actual_date (entered) and approved_date (approval). The actual opening of the successor remains tied to approval because the lock is released when the predecessor is approved (wf_unlock_successors), so the lock cannot be released by the entered date alone.

Recommendation: agree with the owner's recommendation while separating the two matters: the entered date determines the displayed readiness date (which may be in the past, and that is normal), and approval determines the actual opening. This prevents waiting from appearing as delay on the team and preserves the lock.

### Q3: Are the current links binding or advisory today?

Answer: binding, and this is from the code:
- The task_predecessors table has only two identifiers, and every link is FS (migration 0001).
- wf_unlock_successors (migration 0018) moves a closed task to open only if every predecessor is in approved, na, or skipped status.
- swl_blocker (migration 0085) returns predecessor_open:<codes> or gate_closed:<gate> for a locked task in a locked site, and the task stays locked until the blocker clears.
- task-view.service.ts (lines 360 to 374) shows the unapproved predecessor as the lock reason.
- Exception: open sites (workflow_locks=false, 0085) open the task for entry, and an approval that bypassed the lock is flagged lock_bypassed.
- I did not verify every entry path (such as bulk import, which puts rows in pending_previous_approval in migration 0075), and this is checked before implementation.
- There is no milestone-order check in links (see DR7).

### Q4: Are SF links allowed?

Recommendation: not now; deferred until Q1 is settled and a real use exists. The reason is that SF means the successor is not approved before the predecessor starts, and the predecessor's start is undefined in the system (Q1 is open) and there is no lock of this kind, so it cannot be enforced. The owner's view that frequent use reveals a logical flaw is correct as a warning, but it does not serve as a reason to allow it. If allowed later, it would be behind an admin switch, with a warning only at first, and every use recorded.

## 5) Points of disagreement with the file

1. D9 (Gantt): the file defers it, and we judge it implementable now because baseline_date exists and the display is read-only.
2. D11 (what if): the file defers it, and we see it as implementable with conditions because server read previews already exist (admin_wf_task_insert_preview and the migration preview).
3. C4 (daily digest): the file says it builds on an existing daily summary. I found no digest sender; digest_hour is stored in settings and no API code reads it. So it is a new build (M).
4. C5 (periodic questions): the file says it is within X7, but X7 is a weekly status without questions. So it is a new item (S).
5. A11 (conditional formatting): the file counts it as new, but colouring by lateness exists (the SLA column and the "late" filter), so its judgement is present.
6. B4 (quick note with a photo): the file counts it as new, but creating a note with photos exists, so its judgement is present.
7. A8 (commands and shortcuts): the file counts it as new, but Ctrl+K exists for navigation. What is new is only the shortcuts and the sheet.
8. C9 (deleting a list value): the file accepts it with redirection, but owner-answers-2026-11-04.md forbids hard-deleting what data references. We accept it as deactivation with optional redirection.
9. C10 (fields by task type): the file says it did not verify. We verified: not available (applies_to only), and we judge it implementable with conditions because it touches the required fields and the Master export.
10. A15 (mobile cards): the file accepts it, but the separate app is within the mobile plan, so we accept only the web part.
11. Q1: the owner's recommendation is "first submission or the actual start date". We propose actual_start, then path_frozen_at as a fallback, because the second is a system marker and because Q1 is required only for SS and SF.
12. Q4: the file recommends allowing it behind an admin switch. We defer until Q1 is settled (see the answer).
13. Branches agent/docs-hub and agent/wf-gaps: the file counts them as in progress, but locally they carry no commit after main and do not exist on origin. We count them as unestablished until they are pushed. In wf-gaps: the date gate condition (date_field) already exists in wfe_gate_conditions_ok (migration 0090), so part of the item is in main.
14. agent/grid-ui: the file mentions the fixed row and density as something to build, but main has the fixed row (TableKit.tsx, HeaderRow) and comfortable/compact density (tablePrefs.ts and ColumnMenu). The branch modifies the same files and adds automatic width, so it must be reviewed before merging to avoid duplication.
15. C1, C2, C3, and C7: the file counts them as "within X", and they are in phase 8 of the interface plan and not implemented, so it is more correct to schedule them as new work.
16. Counts: the file gives in A) 12 accepted, 3 with conditions, and 2 deferred; in B) 9 accepted, one with conditions, and 3 deferred; in C) 8 accepted and 3 with conditions; and in D) 3 accepted, 3 with conditions, 3 deferred, and two rejections. Our judgements differ in the counts above because of the foregoing.
