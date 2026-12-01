# Automation overview and skipped-run notices (WH-29)

Contract 0.15.1514, migration 1514. Builds on the scheduler registry (1097), the export schedules (0251/0659), the recycle-bin retention (#1531), and ENG-4's pm schedule timer (1455/1472, #1553).

## Scope check against WH-29
- **Retention window for withdrawn files and merged-away sites**: already enforced by #1531 (1451 lists withdrawn document files inside `recycle_bin.settings`, 1454 does the same for merged-away sites and refuses a restore after the window). Nothing added here.
- **Flag schedules pointing at a merged-away site**: already built by #1553 (`site_merged` on the pm schedule screen). Export schedules hold no site; the snapshot schedule is global.
- **Notify the owner and the System Admins once per skipped timer run**: the pm timer has it (1472, `pm.auto_notify`). This slice adds it for scheduled exports.
- **Settings > Automation overview**: this slice.

## Skipped export notices (migration 1514)
- New setting `export.skip_notify` {version, enabled}, OFF by default. Settings door `admin_save_export_skip_notify` (System Admin, reason, If-Match, audit `export_skip_notify_update`); EXECUTE to pmis_app (settings-door rule).
- `export_schedule_mark` is replaced in place (same signature, same grants): when the switch is on and the mark records an error, the schedule owner and every active System Admin get one notification (kind `export_skipped`) per recorded skip. A failure to notify never fails the run.
- The unattended timer now records a lock skip: when the `disable_export` security lock stops a due schedule, the run is marked `skipped: exports are locked by the disable_export lock` (the reason shows on the schedule and the next due moves on, as a pm schedule skip does). Before this slice the schedule silently stayed due. The owner-triggered start (opening Exports) still returns quietly on the lock; the owner is present and sees the schedule state.
- The switch UI sits on the existing Scheduled export screen next to the unattended switch (Settings > Data > Scheduled export).

## Automation overview (read only)
- `GET /settings/automation-overview` (System Admin or an admin.settings view delegate) derives one list of every automatic switch: the scheduler ticks (job_registry + last run from job_runs), the unattended-export switch with its schedules, the skip-notices switch, the dashboard snapshot schedule with its last snapshot, the pm draft timer with its schedules and notices, and the daily-plan copy option. Each row: state, detail, last run, last result, and the link to the owning screen.
- Web: Settings > Alerts > Automation overview (admin only), read-only table. It switches nothing; the links open the screens that do.

## Permission model
One new EXECUTE grant: `admin_save_export_skip_notify(boolean,text,integer)` (settings-door rule). Everything else reuses granted doors; the overview reads through existing readers and read-only tables.

## Out of scope
Per-schedule pause/resume, a notifications history screen, and recurrence-of/carry-over and the comment deep link (spec-only, #1571).

## Recently removed (contract 0.15.1515, switch 0.15.1603 / migration 1603)
- OFF by default: the setting `recently_removed` (migration 1603, guarded pattern: System Admin or all-regions `admin.settings` edit, a reason, If-Match, audited as `recently_removed_update`). While off, `GET /settings/recently-removed` answers `items: []` and the Recycle-bin page shows the note and the enable control instead of the table. The guarded-key triggers of 0072 learn the key.
- `GET /settings/recently-removed` (admin.settings view): the read-only index of retired/inactive admin objects: retired matrix cells (their task definition is inactive), deleted users (tombstones of 0088), inactive register (custom) fields (0018), retired library templates (0150), disabled alert rules (0341) and deactivated saved views (0064). Times and actors come from the row itself; register fields carry no timestamps and report null.
- Nothing is restorable from here: restores stay on the screens that own each kind. Web: a second table on Settings > Registers > Recycle bin, with hover hints on the kind, the label and the removal cell (the exact time and remover).

## Comment-search widening (contract 0.15.1516, no migration)
- `SearchType` gains `status_updates`: weekly status updates found by their summary text (the Sites regions of the caller, as X7); the hit opens `/status-updates?update={id}`, which highlights and scrolls to the update.
- The `meetings` group also matches meetings register records by their stored text (decisions, actions, minutes reference) and deep-links to the record (`/registers/meetings?record={id}` opens the record drawer). The old meetings table title match is kept for its remaining rows.
- Read only; a group the caller may not read is left out as before. No trigram index is added: both tables are small and the search is a bounded substring match like the other groups.
- NOT built (proposal, needs owner scope): comments on status updates do not exist in the data model (comments live on tasks and register records only), so a literal "comments on status updates" group would first need comment support there.
