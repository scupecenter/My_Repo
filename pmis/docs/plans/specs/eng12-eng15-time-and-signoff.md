# ENG-12 time tracking and timesheets, ENG-15 sign-off with a stamp on documents

Status: draft spec. Not built. Both items need new tables, which wait for an explicit yes (see "Database items").

## Checked against the repo (main at migration 1369)
- No time entry, timesheet or work log exists (searched api src, migrations, web src, docs).
- Tasks (`TaskInstance`) carry dates only (planned, actual start, actual, submitted, approved) and a 3-level approval path. No hours.
- Documents: `DocumentSlot` and `DocumentFile` (versioned, sha256, immutable superseded versions, withdraw fields). Approval of a slot is a status, not a signature.
- Reuse, do not duplicate: the 3-level task approval (who approves), audit_log (every write), `StandardTable` and saved views (timesheet grid), my-day (today list), the existing settings pattern (ui.features sections, default off), the download gate and region RLS helpers.

## Benchmarks (general product knowledge, not freshly re-checked)
Jira: log work on an issue, remaining estimate. ClickUp: timer plus manual entry, billable flag, timesheet view. Monday: time tracking column with start/stop and manual edit. Linear: no native time tracking. Take: timer and manual entry on a task, a weekly timesheet per person, submit and approve, totals per task and per site.

## ENG-12
- Entry: person, task, day, minutes, note, billable flag. Timer start/stop on a task (one running timer per person) and manual entry. No AI.
- Weekly timesheet per person: grid person x day, submit for the week, approver from the existing manager relation, return with a note, lock after approval. A locked week changes only through a return.
- Totals per task, site, person; export only through the shared exporter (honours the org download lock).
- Settings (default OFF), EN/AR: enable, allow timer, max hours per day, week start, lock days after approval, require note.
- Rights: a person sees and edits only their own entries; approvers see their reports'; region RLS as everywhere. No change to existing permissions.

## ENG-15
- Sign-off of a document version by a named person with a stamp: name, role, date and time, a short reference, and the file sha256 it covers. The stamp is drawn on the PDF copy only; the original file is never altered.
- A signature is tied to one `DocumentFile` version. A new version needs a new sign-off. Withdraw keeps the signature record and marks it void with a reason.
- Re-authentication by the signer at signing time (existing sign-in check), not a drawn image.
- Verification page: shows the stamp facts and whether the stored sha256 still matches.
- Settings (default OFF), EN/AR: enable, which document types need sign-off, stamp position, stamp text language, who may sign (existing roles).
- Reuses: document slots/files, audit_log, task approval for the order of signers (no new approval engine).

## Database items (need Ahmed's yes before any build)
1. New table `time_entries` (id, person, task_id, site_id, region_id, day, minutes, note, billable, week_id, created/updated, version) with region RLS and a per-person policy.
2. New table `timesheet_weeks` (id, person, week_start, state, submitted_at, decided_by, decided_at, note, version) with RLS.
3. New table `document_signoffs` (id, file_id, slot_id, region_id, signer, role_label, signed_at, sha256_at_signing, stamp_ref, void_at, void_reason) with RLS, insert-only plus void.
4. New ui.features sections `time_tracking` and `doc_signoff` (patch of ui_features_seed and ui_features_validate, same pattern as migration 1076). Default off.
5. New grants/permissions: `time.view` (approver view of reports' entries) and `doc.sign` (may sign). None exists today.
6. Security/sandbox: PDF stamping runs a PDF library on stored files (new dependency or a worker step); re-auth endpoint at signing.
Migration numbers: scan again above 1443 before writing any.

## Build status (ENG-12 follow-ups, WH-16, migration 1520)
Built on top of the ENG-12 base: logged hours beside the planned load on the Workload and Absence pages; the per-task total and a log-time form in the task drawer; the dashboard hours card (catalogue code `time_hours`, in no default layout); the week export as CSV through the shared export path (download lock honoured, audited); the daily-job notices (submit reminder to the person, alert to the holders of approvals.approve in the regions of a submitted week); the day marks (weekend, confirmed holiday, recorded leave count as zero hours, with a warning); suggested rows from touched tasks and the planned work of the week (suggest only); and "copy last week" rows through the normal save door. Notes: absences carry no approval state, so a recorded absence is the leave of item 7; the Daily Plan signal of item 8 is the planned and actual task dates it itself lists, since the plan rows are site-scoped.

## Build status (ENG-12)
Built in migration 1452: tables time_entries (with the running-timer columns started_at/running) and timesheet_weeks with region RLS; the definer doors time_entry_set, time_timer_start, time_timer_stop, time_week_submit, time_week_decide; the ui.features section time_tracking (default off); the grant time.view; the API (week, entries, timer start/stop, submit, decide, team); the Timesheet page and Settings > Screens > Time tracking; contract 0.15.1452. ENG-15 is not built.

### Hook for the capacity and cost reports
`public.time_totals(p_from date, p_to date)` (1452, STABLE, EXECUTE to the app role) returns minutes and billable minutes per person, task and region in a day range - the feed the capacity plan (0666) and the budget/cost tracking (0672) read for actual hours. It returns only the rows the caller may already read (own rows; other people need time.view in the region), so the reports inherit the normal visibility rules. No new table; running timers are excluded until stopped.
