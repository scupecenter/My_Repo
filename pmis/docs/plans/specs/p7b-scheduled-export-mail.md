# P7(b): scheduled export, unattended run and mail

Status: built (PR #568, migration 0659, contract 0.15.584). Ops page: `docs/ops/scheduled-exports.md`.

## Agreed details
A scheduled export (Settings > Data > Scheduled export, migration 0251) can run without its owner signed in and can mail its owner when it is done or failed. A schedule can export one register or Master view as well as parts and regions.

## Rules
- Additive migration 0659 (mirror `db/sql/658_scheduled_export_mail.sql`); no new table; the mail kind `export_ready` is patched into `mail_kind_catalogue()` in place.
- System switch `export.unattended`, default OFF, changed by a System Admin with a reason and If-Match, audited. While OFF nothing runs unattended and schedules stay due.
- Two options per schedule, set by the owner: `mail` and `unattended`. `spec.view` takes the body of `POST /exports/master`.
- Unattended means no session: the job opens the transaction as the owner with `via = job`, and rights, grants and regions are derived live at run time. Inactive or deleted owners are skipped. Failures go to `last_error`. The idempotency key is the schedule plus its due instant.
- `export_schedules_due_unattended()` refuses any signed-in actor and returns nothing while the switch is OFF.
- Mail is text only: schedule name, outcome, row count and the link to Exports. No file and no data. Dedup key per job.
- The hourly timer lives in `ExportSchedulesService` (needs `JOBS_ENABLED`, advisory lock). No change to JobsService.
- The principle that no job runs as a person (0251) is relaxed for this feature only, because the job runs as the schedule owner with rights re-derived live.

## Connections
Registers (export of a register view through the normal start path), Settings (existing Scheduled export screen and the switch), Notifications (mail kind), rights (none widened), audit (`export_unattended_update`, `export_schedule_save`, `master_export.start/done`), data reset (no new table). Hub D55, gear and quick access, templates, auto-fill and automation: not touched.

## Reserved numbers (used)
prisma 0659, label 0.15.584
