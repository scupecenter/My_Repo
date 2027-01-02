# 06 — Administrator guide

For whoever holds the System Admin role or is delegated part of it. The full description of the settings is in section 10 of [01-system-overview.md](01-system-overview.md). The technical server commands are in `infra/RUNBOOK.md`.

## 1. Fixed rules

- Every change to a setting needs a **reason**, and is recorded with its value before and after. Anything linked to data is disabled, not deleted.
- No one grants themselves a permission. At least one active admin always remains.
- Sensitive actions (override, reopening, editing dates) need additional verification (step-up) and carry an "Admin override" badge.
- Do not put passwords or keys in any file or message.

## 2. Users and roles

1. A new account is created "awaiting assignment" at first sign-in, and sees nothing.
2. Assign the role, team, permission level, regions, units and validity date. Assignment can be made from the role (several staff at once) or from the person (several roles).
3. For absence or leaving work: disable the account and do not delete it, and reassign the open tasks with a written reason (nothing transfers automatically).
4. Delegation: any permission to a person, role or group, for one region or more, for a duration or until revoked.

## 3. Responsibility matrix

- It determines who holds the entry, review and approval levels for each stage and each register. A cell accepts people, roles and groups.
- Changing the number of levels (from 1 to 3) applies to new tasks and to open tasks not yet submitted.
- Check "Matrix coverage" after every change: no cell without an owner. A task without an owner goes to the System Admins' inbox.

## 4. Daily settings

| Setting | Where | When to change it |
|---|---|---|
| Lists (site types and scenarios) | Settings ← Lists | Before loading data, and when adding a new value |
| Holidays and weekend days | Settings ← Work calendar | At the start of each year |
| SLA and weights | Settings (SLA and weights section) | Only by the owner's decision, because they change the indicators. A task keeps a copy of the SLA from when it was opened |
| Custom fields | Settings (Fields section) | When a new column is needed in a register |
| Email and notification rules | Settings (Notifications section) | When who receives what changes |
| Protection (locking and preventing sharing and export) | Settings (Protection section) | When needed, and every change is recorded |

## 5. Data

- **Loading the Master:** follow `docs/ops/site-master-migration.md` in order: freeze, backup, settings, column matching, comparison trial, apply, verify, owner sign-off.
- **Data Hub:** gathers import, column matching, reset and the recycle bin.
- **Data reset:** two admins approve, and choosing the backup is a question in every request (default: a recent backup is required). Do not use it after real data has been entered. Details are in `docs/ops/data-reset.md`.
- **Export:** respects the export lock. Check the export schedule before relying on it.

## 6. Backup and restore

- The nightly backup of the database and files is automatic. When it fails, an alert email arrives, and the attempt appears in Logs ← Job runs.
- Every quarter: run the restore drill on a temporary environment, and record the result in `infra/restore-drill.md` (the procedure is in `infra/RUNBOOK.md`). A quick logical-copy drill: `infra/backup/drill-logical.sh`.
- Do not run a restore on the live server without the owner's decision.

## 7. Daily monitoring (five minutes)

1. Logs ← Job runs: no failed job.
2. Alert email: no failed-backup message.
3. Sign-in and audit log: no strange activity (repeated failed sign-ins, unexplained overrides).
4. Tasks without an owner and the System Admins' inbox: empty.
5. Disk space above the alert threshold.

## 8. When a problem occurs

| Symptom | First action |
|---|---|
| No one can sign in | Check the service status on the server (RUNBOOK), then the company identity alerts |
| Slow page | Record the page, time and number of users, and review `docs/ops/load-test.md` |
| Wrong data after a load | Do not correct it by wide manual editing: stop, and follow the rollback section in the migration guide |
| Suspected breach | Change the passwords and keys concerned and inform the owner immediately, and preserve the audit log |
