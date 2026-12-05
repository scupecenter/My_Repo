# R2-8 - Recurring records: optional automatic due notice

Status: draft. Contract 0.15.1164, migration 1164 (mirror `db/sql/1163_pm_due_notice.sql`).

An optional automatic notice for recurring records (PM schedules), OFF by default.

## What it does

- `PmSchedules` and `PmSchedulesInput` gain `notify_due` (default false). Manual "Create draft" stays the default.
- When on, the daily job writes one in-app notice per person of the register module per due schedule.
- The job never creates a record and acts as nobody.
- Edited in Settings (`PmSchedulesSettings`) through the existing `admin_save_pm_schedules` path (reason, If-Match, audited).

## Out of scope

- Automatically creating the recurring record itself.
- Any change to who receives other register notifications.
