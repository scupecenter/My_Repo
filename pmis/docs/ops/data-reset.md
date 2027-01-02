# Project data reset: the contract

Owner request (2026-11-23): "reset all data in the system except the users and accounts". Scope approved by the owner the same day: keep identity,
configuration, the staff registry and all logs; delete the project data (sites and everything hanging off them, registers, documents, imports,
notifications, snapshots). Owner decisions 2026-11-24: the same reset is also a function of Settings, run by two System Admins (four eyes), and only
after a recent successful database backup. Owner decision 2026-11-24 (migration 0152, contract 0.15.71): the reset is **selectable**. The requesting
System Admin chooses what is reset (the parts below); the two approving System Admins see and approve exactly that scope. "Everything (as today)" stays
one click and is the default of the operator script; three optional identity parts (users, roles, staff) are never part of it. Owner decision
2026-11-25 (migration 0154, contract 0.15.72): "I need an option to choose if I need to take a backup or not; if I do not need a backup I can clean and
reset the data." The backup precondition of a Settings run is a **choice of each request** (see "The backup choice of a request"); requiring a recent
backup stays the default.

This page is the reviewable contract of the reset, both ways. Both say the same as this page, table for table, because both call one database function:

| File | What it is |
|---|---|
| `apps/api/prisma/migrations/0146_settings_data_reset/migration.sql` (mirror `db/sql/145_settings_data_reset.sql`) | The reset role, the request tables, the guards and the Settings doors `admin_data_reset_*`. |
| `apps/api/prisma/migrations/0152_data_reset_scope/migration.sql` (mirror `db/sql/151_data_reset_scope.sql`) | The latest plan `data_reset_plan()` (every table with its decision, its part and the parts of its rows), the catalogue `data_reset_parts()` and the closure `data_reset_closure()`, the reset `data_reset_core()` (counts per table and per part, deletes, checks, session end, audit row), the identity writes `idm_data_reset_identity()`, the scope of a request and its hash. |
| `apps/api/prisma/migrations/0154_data_reset_no_backup/migration.sql` (mirror `db/sql/153_data_reset_no_backup.sql`) | The backup choice of a request (`require_backup`), its binding hash `data_reset_request_hash()`, and the doors that read it (request, approve, start, execute, the row guard). |
| `tools/data-reset/reset-project-data.sh` | The operator way. Run as root on the server. Dry run by default; `--execute` backs up, stops the API, resets, quarantines the files. |
| `tools/data-reset/reset-project-data.sql` | The operator's database wrapper: one transaction around `data_reset_core`, printing the plan, the files and the result. |
| Settings > Data > Data reset (`apps/web/src/pages/settings/DataReset.tsx`, `apps/api/src/settings/data-reset.*`) | The in-app way (contract 0.15.62, scope 0.15.71): choose the parts, request, approve, run, progress, result. |
| `tests/ops/reset-project-data.test.mjs` | Test of the operator way on a scratch database built from every migration, with synthetic data (`tests/ops/reset-seed.sql`); it also checks that this page lists every table of `data_reset_plan()` with the same decision. |
| `apps/api/test/settings-data-reset.test.ts`, `tests/db-security/cases/E10_settings_data_reset.sql` | Tests of the Settings way (the API on the same synthetic data) and the database refusals. |

## Parts (what can be reset)

The catalogue is `data_reset_parts()`: a stable code, the labels EN/AR and `depends_on`. **When a part is reset, every part that depends on it is reset
too.** The database computes the closure (`data_reset_closure`): the API passes the codes the requester ticked and never trusts any other list; the
screen shows the parts the closure added as a warning before the request. Every site-scoped part depends on `sites`, so choosing the sites resets every
register, the documents, the imports, the Daily Plan and the KPI snapshots with them. "Everything (as today)" is every project part (no list = everything).

| Code | Part | Depends on (reset with) | Tables (rows that go) |
|---|---|---|---|
| `sites` | Sites, tasks, milestones, gates and baselines | none | sites, clusters, task_instances and their steps, level holders and votes, delay periods, cover decisions, admin overrides, gate state and events, site snapshots, workflow migrations, site drafts, baselines; follows of sites (watches); task comments, task drafts, two-level conversions of tasks; the site creation register. |
| `documents` | Documents and generated forms (Library) | sites | document slots and files of tasks and sites, task and record snapshots, site overrides, Library generated documents, wiki pages with their history and site links; also the documents of project records (a record's documents go with its register too). Company and team documents stay. |
| `imports` | Imports, upload batches and exports | sites | import batches no kept row points at, their rows and background runs, uploads, the legacy Master reconciliation, export jobs, transient markers. A batch that tasks, site drafts or register records point at goes only with them. |
| `notifications` | Notifications, inbox and follows | none | notifications, watches. (`mail_outbox` is a log: KEEP.) |
| `daily_plan` | Daily Plan | sites | daily_plans, daily_plan_rows. |
| `kpi` | Project Status and KPI snapshots | sites | progress_snapshots, dash_snapshot_runs, ps_manual_values, ps_manual_plans. |
| `procurement` | Procurement (PR / PO / WO, assignments) | sites | its register records (procurement, procurement_hlc) with their steps, holders, locks and scope checks, procurement_records, assignment_readiness, HLC links to its orders, its documents, comments and drafts. |
| `gecol`, `hlc`, `permits`, `warehouse`, `quality`, `issues`, `risks`, `change_control`, `readiness`, `as_built`, `meetings`, `rf_design`, `acquisition`, `dismantle`, `deliverables` | One register each | sites | the register records of that register (permits: all four Permits & HSE registers; quality: Quality and Quality TE) with their steps, holders, locks, documents, comments and drafts, and its typed tables: gecol_records; hlc_records, hlc_legacy_migrations, hlc_pr_links; permit_records; wh_movements, wh_movement_lines, wh_movement_lots, warehouse_serials, warehouse_site_qty; quality_inspections, snags, snag_photos, snag_level_voters; issues; risks; change_requests, site_scope_exceptions; readiness_handover; as_built_records; meetings, meeting_actions; rf_design_records; acquisition_candidates. |
| `car_dispatcher` | Car Dispatcher bookings (the vehicles stay) | sites, procurement | booking records, vehicle_reservations. |
| `financial_advances` | Financial Advances | sites, procurement | advance, expense and settlement records. |
| `contracts` | Contracts (lifecycle, amendments and events) | sites | pmo_contracts with its amendments and events. |
| `users` | Users: deactivate every account except the System Admins | none (optional, never in everything) | `users` rows stay; status `disabled`. |
| `roles` | Roles, groups and delegations | none (optional) | user_role_assignments with their regions, modules and profiles; delegations with their grants and regions; groups but the System Admins group, with their members. |
| `staff` | Staff registry and absences | none (optional) | staff_registry, absences. |

The Contractors register (companies, teams, contracts) and the vehicles of the Car Dispatcher are master data: kept by every scope (no part), as before.
A register key without a part (a register added by a later migration) stops the reset like an unclassified table (`data_reset_register_part`).

**Shared tables.** The MIXED tables are split row by row: each row has the parts of what it belongs to (`parts_expr` of the plan, computed before any
delete), and goes when they overlap the closure. A slot or file of a register record belongs to that register and to `documents`; a comment, a lock,
a step or a draft to its record or its task; an import batch to what points at it (with the sites part when several parts point at it); an envelope
(`stored_object_meta`) to the files it protects. The checks are the same for every scope: a row of the scope left behind, or a kept row lost, rolls
everything back.

**Kept tasks are recalculated.** When the sites are kept but a register that feeds their dates goes (Change Control, Permits & HSE), the delete
triggers of those registers recalculate the milestones and gate states of the kept sites, as any change of those registers does. The reset accepts
exactly that: new gate states, calculated milestone steps and gate events of kept sites, and audit rows `milestone_prefill`, `milestone_calculated`,
`milestone_recalculated`; any other row written by the system meanwhile rolls the reset back.

### The identity parts and their safeguards

- **users**: every account is deactivated (status `disabled`, as Users & Roles does), except the members of a System Admins group (whatever their
  status), the break-glass account, accounts already disabled, soft-deleted or purged, and always the requester, the approver and the runner. The rows
  stay (audit attribution, task history); every session ends (`project_data_reset`); one summarised audit row lists the accounts (id and employee ID,
  `after.identity.users`). A deactivated account is reactivated later through the normal path (Users & Roles, `idm_set_user_status`). The saved views
  shared by a deactivated owner move to the direct manager, as on every deactivation (`sv_owner_left`; its audit rows `saved_view.owner_left` are
  accepted by the checks).
- **roles**: role assignments (and their regions, modules and profiles), delegations (and their grants and regions), and every group other than a
  System Admins group, with its members. Role definitions, their defaults, permission profiles, their grants and field rules stay. A group that kept
  configuration still names (a holder of the Responsibility Matrix, a staff registry visibility entry) is emptied, not deleted, so no kept row names a
  deleted group (its matrix cells then have no holder from it and go to the System Admins as "no holder").
- **staff**: the staff registry and the absences are emptied. The visibility settings (`staff_registry_visibility_*`) stay: they name roles, groups and
  users, and none of those is deleted (a group they name is kept). Without registry rows a first sign-in that checks the employee ID finds nothing until
  the registry is loaded again.
- The System Admins group and its members are never touched, so the last-admin guard (`idm_last_admin_check`) holds and no System Admin loses admin
  rights. The identity writes go through `idm_data_reset_identity` (owner `pmis_identity_owner`, as every `idm_*` function; the 0009 backstops let only
  that role write users, groups and group members, and no trigger is weakened). It runs only inside a running reset (`data_reset_deleting`) and only the
  reset role may execute it. The staff registry guard (`people_staff_no_delete`) lets the reset role through inside the running reset, like the other
  delete guards since 0146.

### The backup choice of a request

Since migration 0154 (contract 0.15.72) the requesting System Admin chooses, on the request form, between:

- **Require a recent backup (recommended)**: the default, and the behaviour before 0154. The run is refused (409 `backup_missing`) until the System Log
  records a successful backup within `backup_max_age_hours` (see "Backup rule").
- **Run without a backup**: the screen shows the red warning "This reset runs WITHOUT a backup: the deleted data cannot be restored" and asks for the
  extra typed phrase `NO BACKUP` (`no_backup_confirm`; 422 `confirmation_mismatch` at `/no_backup_confirm` otherwise). Decision: the reason of the request
  (10 characters or more) is the reason of the choice; there is no second reason field. Only the backup check of the start is skipped: two System
  Admins, the step-ups, the typed phrase `RESET <database>`, the expiry, "no reset running", the scope hash, the maintenance mode, the storage and
  quarantine checks and the coverage check of the plan all stay.

The choice is stored on the request (`data_reset_requests.require_backup`, boolean, NOT NULL, default true; a request open when 0154 ran keeps true) and
never changes (the row guard, also for the superuser; `pmis_app` has no right on the table). It is part of what the approver approves: the request's
`scope_hash` is `data_reset_request_hash(closure, require_backup)`, equal to the 0152 hash of the closure (`scope.hash`) when a backup is required and a
different, domain-separated SHA-256 when it is not. The approver sends the `scope_hash` they read; the hash of the other choice is 409 `scope_changed`, and
`data_reset_check_scope` recomputes it from the stored parts and choice at approve, start and execute. A client that omits the field gets the old
behaviour (a backup is required). The approver and the runner see the choice read-only on the request, with the red warning when it is "without".

The choice is written into the audit rows `data_reset_request`, `data_reset_approve`, `data_reset_start` (with `backup_ok`, whether a backup within the
window existed anyway) and `project_data_reset` (the reset's own row, in its detail), into the request's `result.require_backup` and into the security log
row of the completion. A run without a backup records `backup` = null unless a backup within the window happened to exist. A new admin setting to turn
the option off (`allow_no_backup`) was not added (owner: the option is available; keep it simple).

### The scope of a request

The request stores the requested parts, the normalised closure (`scope`, jsonb) and its SHA-256 (`scope_hash`). The approver sees the scope read-only
with its counts and sends the `scope_hash` they saw: a different hash is 409 `scope_changed`. The approval records `approved_scope_hash` (a CHECK keeps it
equal to `scope_hash`); start and execute check again that the closure of the requested parts is still the stored one (a newer version of the dependency
map refuses with 409 `scope_changed`). The scope of a request never changes (row guard): a changed scope is a new request. A request without parts is
everything. `GET /settings/data-reset/plan?parts=...` (`data_reset_dry_run`) counts a scope per part and per table without changing anything.

### Narrowing a scope (migration 0370, contract 0.15.265)

A scope may carry a filter (`scope.narrow`: `regions`, `batches`, `from`, `to`; every given filter must match; days are in the system time zone, first creation date). It is part of the
`scope_hash` the approver sees and cannot change after the request. `data_reset_narrowable()` lists the parts that accept it: acquisition, car_dispatcher, deliverables,
dismantle, financial_advances, gecol, hlc, invoices, issues, permits, procurement, readiness, rf_design, risks. The filter is entity-level: it selects whole records, and their satellite
tables (comments, history, documents) follow the record. car_dispatcher, financial_advances and invoices follow the selected procurement records. `sites`, quality, warehouse,
as_built, meetings and change_control, and any scope with an identity part, are refused with a clear error: their tables link to a site or a process, not to one record.
What narrowing `sites` would take: a per-site closure map (every table keyed by site, task, gate, baseline and document), a rule for what happens to the register records
of a kept site, and a dry run that proves no orphan is left. `GET /settings/data-reset/narrow-options?part=` lists the regions and recent import batches.
The tests are in `tests/ops/narrow/`.

## Which way

- **Two or more active System Admins:** Settings > Data > Data reset (below). Nothing is done on the server by hand; the backup is the nightly
  pgBackRest backup that the System Log records.
- **One active System Admin** (the screen says so; a request is refused with 409 `single_admin`): the operator script on the server. There is no bypass.
- Both are never run at the same time: they share the advisory lock `353383097684` of `data_reset_core`. The script refuses while a reset approved in
  Settings waits to run or runs; Settings refuses (409 `reset_running`) while the script runs, and the script stops the API anyway.

## In Settings (two System Admins)

Every step is a System Admin acting without delegation (a delegate gets 403 on every route; the menu entry is hidden for everyone but System Admins), in
a live session of their own, with a step-up (`stepup_max_age_seconds`). Every write is audited with before and after and written to the security log
(event `project_data_reset`, `detail.step` = `request`, `approve`, `cancel`, `start`, `completed`, `failed`, `files`).

1. **Request** (`POST /settings/data-reset/requests`): the parts (none = everything; see "Parts"), a reason of at least 10 characters, the typed phrase `RESET <database>` and the backup choice (`require_backup`, default true; false needs `no_backup_confirm` = `NO BACKUP`; see "The backup choice of a request"). Refused while another
   request is open (one open request at a time, a unique index), with fewer than two active System Admins, or while a reset runs. The request expires
   after `data_reset.settings.request_expiry_minutes` (default 30). The other active System Admins are told in-app.
2. **Approve** (`POST .../approve`, If-Match, the `scope_hash` shown): a DIFFERENT System Admin (another user and another session, checked by the database and by a CHECK
   constraint; 403 `self_approval_forbidden`), with a reason of at least 10 characters. Approving runs nothing.
3. **Cancel** (`POST .../cancel`, If-Match): any System Admin, with a reason, while the request is requested or approved.
4. **Run** (`POST .../run`, If-Match): the requester or the approver (decision: either of the two people who agreed, never a third admin), with the
   typed phrase again, while the request is approved and not expired. Refused (409, nothing changes) when:
   - the request requires a backup (the default) and the System Log has no successful database backup within `data_reset.settings.backup_max_age_hours`
     (default 24; `backup_missing`, see "Backup rule"; the message says a new request can be made without the backup requirement). A request made
     without a backup skips this check only;
   - the documents are in S3/MinIO (`storage_not_supported`; see Open);
   - the quarantine directory cannot be made inside the document store (`quarantine_unavailable`);
   - a table has no decision in the plan (`plan_incomplete`), or a reset runs (`reset_running`).

   The API answers 202 and runs the database part in the background, as the runner, in a transaction of its own (one hour at most):
   `admin_data_reset_execute` calls `data_reset_core` (the transaction below) and keeps the runner's own session; every other session ends. Afterwards
   the API moves the files (below) and records each outcome on the request. The screen follows `GET /settings/data-reset/requests/{id}` every two
   seconds.
5. **Result and restore**: the screen shows the audit row id, the sessions ended, the files moved, missing and refused, the quarantine directory, and
   the restore steps (below).

States: `requested` → `approved` → `running` → `files_pending` → `completed`; `cancelled`, `expired` (closed by the next door that meets it), `failed`
(the transaction rolled back: nothing was reset; the error is on the request). A request is evidence: never deleted, a closed one never changes.

**Maintenance.** While a run's transaction is open (`data_reset_maintenance()`: a request `running` for less than two minutes, or the advisory lock
held), every API route except `GET /settings/data-reset`, `GET /settings/data-reset/requests/{id}`, `GET /auth/session` and `GET /health` answers 503
`maintenance` (`Retry-After: 30`), before the session guard and before any transaction. The run waits until the requests already in flight in its
process have finished (15 seconds at most). A run whose API process stopped holds no lock: after two minutes it no longer counts, the screen shows it as
interrupted (`stalled`), and Cancel closes it as failed (nothing was reset, the transaction died with the process).

**The database part runs once.** `admin_data_reset_execute` refuses a request that is not `running` or was already committed, a caller that is not the
runner in the runner's session, and a start older than two minutes; a second start of the same request is 409 or 412 (the version moved).

**Files.** After the commit the API (the owner of the store) moves the stored files of the deleted rows into `<STORAGE_DIR>/.pre-reset-<UTC timestamp>`
with the rules of `reset-project-data-quarantine.sh` (`apps/api/src/settings/data-reset-files.ts`): the key format, no empty, `.` or `..` component, no
symbolic link on any component, a regular file only, the resolved path inside the resolved store, never over an existing file, never a delete. A refused
or missing key is left in place and recorded. The list is written next to it (`<quarantine>.manifest`) and on the request (`data_reset_request_files`).
The quarantine is inside the store, not beside it as with the script, because the API may write only the store (systemd `ReadWritePaths`; the data root
is root 0755) and so the move stays a rename on one filesystem; no storage key can name it (a key never starts with a dot). If the move fails as a
whole (the store cannot be read), the request stays `files_pending`: `POST .../retry-files` (any System Admin, reason, step-up, audited) moves the keys
still pending; the database part is never run again. A key found already in the quarantine counts as moved.

**Backup rule.** `infra/backup/db-backup.sh` writes, after a successful pgBackRest backup to at least one repository, one System Log row: source `backup`,
level `info`, message `Database backup completed (<mode>, <type>) to repository <n>`, context `{"script": "db-backup", "event": "backup_ok", "mode",
"type", "repos", "failed", "stanza"}`. The run needs such a row with `type` `full` or `diff` younger than `backup_max_age_hours`. Before migration 0146
the scripts wrote only a `job_runs` row on success and System Log rows only for problems (`db-backup-check.sh`, level `error`, and `info` "healthy
again"), so a server needs the updated `db-backup.sh` and one backup after it. The source `backup` is reserved for the server's scripts:
`log_system_write` refuses it from a `pmis_app` session, so the API (or anything that holds its connection) can never fake a backup. The screen shows the
last success (time, type, repository) and the latest backup-check error newer than it.

**Settings.** `data_reset.settings` (guarded: only `admin_set_data_reset_settings`, a System Admin, reason, step-up, If-Match, never while a request is
open): `request_expiry_minutes` 5 to 240 (default 30), `backup_max_age_hours` 1 to 72 (default 24).

**Restore after a Settings reset** (the screen prints the paths; after a run without a backup there may be no backup to restore the database from, and
the screen says so: only the files in the quarantine can be put back): the database from the backup the run relied on, to the moment before the reset
(`run_started_at`): `db-restore.sh --pgdata <scratch> --port <scratch port> --target-time '<run_started_at>' --keep-running` (infra/RUNBOOK.md, section
8), then stop the API, replace the live database with a dump of the restored one (`pg_dump -Fc` from the scratch port, `dropdb`, `createdb`,
`pg_restore --exit-on-error`), start the API; the files with `sudo -u sham cp -a -n <quarantine>/. <STORAGE_DIR>/`. A restore loses the reset's
audit row and anything written after the target time.

## How to run the operator script

```bash
sudo bash pmis/tools/data-reset/reset-project-data.sh                 # dry run: per table, rows to delete and rows kept; changes nothing
sudo bash pmis/tools/data-reset/reset-project-data.sh --execute --reason "Owner request 2026-11-23: start the real data load"
sudo bash pmis/tools/data-reset/reset-project-data.sh --parts issues,risks             # dry run of a chosen scope (the database adds the dependent parts)
```

`--parts a,b` (codes of "Parts", separated by commas) resets only the closure of those parts; the dry run prints the scope and what the dependencies
added. Without `--parts` the script resets everything as before 0152 (every project part, no identity part). With `--parts users` the script has no
requester or approver: the System Admins and the break-glass account are the accounts kept.

`--execute` on a terminal asks for the phrase `RESET <database>` (for example `RESET pmis`). Without a terminal it refuses, unless both
`--yes-i-have-a-backup <dump>` (an existing `pg_dump -Fc` file that `pg_restore --list` reads) and `--confirm "RESET <database>"` are given.
The backup choice of migration 0154 is a Settings choice only: the operator script is unchanged and always takes its own `pg_dump` before it resets.
The database name and port come from `DATABASE_URL` in `/etc/sham/sham.env` (written by the installer; port 5433 when the URL has none),
the documents directory from `STORAGE_DIR` (default `/var/lib/sham/files`). The superuser is reached with `sudo -u postgres psql`.

Steps of `--execute`, stopping at the first failure (nothing changes before step 4 succeeds):

1. dry run (the plan is printed), reason check (at least 10 characters), confirmation;
2. free space check in `/var/backups/sham`: database size + documents size + 10 % + 256 MiB;
3. `systemctl stop sham-api`, then wait until no application connection is left (the service is started again on exit, whatever happens);
4. full backup: `pg_dump -Fc` to `/var/backups/sham/pre-reset-<timestamp>.dump`, verified with `pg_restore --list` (the list must hold the
   `audit_log` and `users` data), and `tar` of the documents directory to `pre-reset-<timestamp>-files.tar`, verified with `tar -t`;
5. `reset-project-data.sql` in ONE transaction (`data_reset_core`, see below); its output is kept in `pre-reset-<timestamp>.log`;
6. the stored files of the deleted rows are moved (`mv`, a rename on the same filesystem, never a delete) to
   `<STORAGE_DIR>-pre-reset-<timestamp>`, with a manifest `<...>.manifest` (MOVED / MISSING / REFUSED per key). The script stops before the
   backup if `STORAGE_DIR` is a mount point (the quarantine would be a copy, not a rename), if `STORAGE_DIR` or its parent is a symbolic link
   or `STORAGE_DIR` resolves elsewhere, or if the parent is not owned by root or is writable by group or others. The move itself
   (`tools/data-reset/reset-project-data-quarantine.sh`) runs as the owner of the store through `runuser`, never as root, and refuses a key that is
   empty, absolute, has an empty, `.` or `..` component or is not in the API's key format, a key with a symbolic link on any component under the
   store, a target that is not a regular file, and a target whose resolved path leaves the store. A refused key is listed in the manifest and the
   summary and left in place, never deleted;
7. the API starts again; the summary prints the audit row id, the number of ended sessions, the files moved, the restore commands and how to
   delete the quarantine later.

Restore (printed by the script with the real paths): stop the API, `dropdb`, `createdb`, `pg_restore -d <db> --exit-on-error <dump>`,
`cp -a -n <quarantine>/. <STORAGE_DIR>/`, start the API. A restore loses the reset's own audit row and anything written after the backup.

## The transaction (`data_reset_core`, both ways)

`data_reset_core` and `data_reset_plan` are owned by the role `pmis_reset_owner` (NOLOGIN, BYPASSRLS), the only role with SELECT on every table of the
plan and DELETE on the DELETE and MIXED tables; EXECUTE is granted to `pmis_definer` (the Settings doors) only, and the superuser (the script) may call
anything. No other definer function gains these rights.

1. Only with execute: a reason of at least 10 characters; the advisory lock `353383097684` (one reset at a time, the script and Settings alike); for the
   script, no Settings request approved or running; `lock_timeout` 60 s.
2. Coverage: every base table of the `public` schema must be in the plan, every table of the plan must exist, every table that may lose rows must
   have a place in the delete order, every register key a part, the reset role (and for the identity parts the identity owner) must hold its rights on
   each, and no trigger of a plan table may be disabled; otherwise the reset stops (a table added by a later migration has to be classified here and in
   `data_reset_plan` first, and granted to the reset role).
3. Only with execute: locks on every table of the plan, in name order: EXCLUSIVE on the DELETE and MIXED tables, SHARE on the KEEP and log tables.
   Plain reads go on; every writer (a timer, a sign-in, another API process) waits until the commit. Then the marker `data_reset_marker` (the id of
   this transaction). The transaction runs at READ COMMITTED (the script's wrapper and the API alike): every statement after the locks sees all that
   was committed before them, and nothing can be committed into a table of the plan until the reset ends, so no row written just before the reset can
   stay behind unseen, and no timer can change a count under the checks. The reset role holds UPDATE on the KEEP and log tables only because
   `LOCK ... IN SHARE MODE` requires it; its code updates no KEEP table but `user_sessions` (to end the sessions).
4. Counts before: total rows, and kept rows (the `keep_where` of the plan) for every table. A dry run returns here (the temporary tables are dropped).
5. Deletes in foreign-key order, never `TRUNCATE`, no trigger disabled. The stored-object keys of the deleted rows are returned; a key that a kept row
   still names (a kept document file, a blank form, a template version) is never listed.
6. Checks, before anything is added to the logs: every KEEP and log table has exactly its row count of before; every MIXED table holds exactly
   its kept rows (none lost, none left over); every DELETE table is empty. Any difference: `RAISE EXCEPTION`, everything rolls back.
7. Every open session ends except the kept one (Settings: the runner's own session; the script: none kept) (`revoked_at = now()`,
   `revoke_reason = 'project_data_reset'`, `revoked_by` = the runner in Settings, NULL for the script); the session trigger writes one row per session
   to the security log, on its hash chain (`session_ended`, or `session_revoked_by_admin` when another admin ended it).
8. One audit row: action `project_data_reset`, entity `system` / `project_data`, `before` = rows per DELETE and MIXED table, `after` = rows deleted per
   table, kept rows per MIXED table, sessions ended, the kept session, files quarantined, and the caller's detail (the script: the operator's login, the
   backup path, `via` the script; Settings: `via` `settings`, the request, the requester, the approver, the runner, the approval reason, the backup row,
   the quarantine directory). Actor: none for the script (the operator acts on the server, as the migrations do), the runner in Settings. Counts only,
   never a value of a deleted row. The reason is the operator's `--reason` or the request's reason. The audit triggers seal it on the chain.
9. Final check: the Audit Log and its chain grew by exactly one row (the reset row, sealed); the security log grew by exactly one row per ended
   session; no other log moved. The marker is removed. The caller commits.

A dry run takes no lock stronger than a read lock and writes nothing but its own temporary tables, so it is safe while the API runs.

## Guards

- The Audit Log, its chain and field changes, the security log and its chain, the System Log, job runs, deployments, the mail outbox and the
  integrity runs are KEEP: nothing in the reset deletes or updates them, and their own triggers refuse it anyway.
- The row guards that refuse every DELETE (`doc_files_guard` "a stored document file is never deleted", `snag_photos_guard`, `dash_owner_rows_frozen`
  of `task_delay_periods`, `ps_manual_values`, `ps_manual_plans`, `dash_snapshot_runs`) and the backstops (`reg_backstop`, `wf_backstop`) let a DELETE
  through only when the current role is `pmis_reset_owner` AND `data_reset_marker` holds the id of the current transaction (`data_reset_deleting()`).
  Only `data_reset_core` writes the marker (pmis_app has no right on it), inside its own transaction, and removes it before the commit; an
  uncommitted marker is invisible to every other session. Before migration 0146 the script disabled `document_files_guard` and truncated the frozen
  tables; it no longer does either. The files themselves are not deleted: they are moved to the quarantine directory.
- The rows of `data_reset_requests` and `data_reset_request_files` are never deleted; a closed request and a decided file outcome never change.
- Tables that are append-only by design and are logs stay KEEP (`status_transitions`, `status_updates`, `mail_outbox`; see Open).

## Decisions per table

KEEP = every row stays. MIXED = the kept rows named in the last column stay, the rest go. DELETE = emptied. "Kept records" means the register
records of the Contractors register (companies, teams, contracts) and the vehicles of the Car Dispatcher: they are master data, not project data.

### Identity and access (KEEP)

| Table | Decision | Reason |
|---|---|---|
| m365_file_links, m365_file_events, m365_connection_tests, m365_decision_queue, m365_oauth_states, m365_sync_state | KEEP | SharePoint/OneDrive file links, operation history, connection tests, decision queue, OAuth states and two-way synchronization state (migration 99966): organisation records, never deleted by a reset. |
| api_tokens | KEEP | The personal API tokens of Settings > Security > API tokens (migration 0890): hash, prefix, scopes, end date, who made and who ended them. Access control and evidence, never deleted by a reset; the end of a token is a flag, not a delete. |
| google_meet_meeting_links | KEEP | Google Meet link per Connect meeting (migration 99989): status, Google event id, Meet code and join link, error. Organisation record, never deleted by a reset. |
| google_meet_connection_tests | KEEP | Recorded Google Meet connection tests (migration 99989): ok flag and detail. Evidence, never deleted by a reset. |
| ext_integration_settings | KEEP | External integration settings (migration 4296): SCIM, e-signature, ERP and release switches, config and encrypted secrets. Organisation configuration, off by default. |
| ext_integration_kinds | KEEP | External integration kind catalogue (migration 99999980): the governed kind list ext_integration_settings references. Organisation configuration, kept like ext_integration_settings. |
| intfw_connections | KEEP | Generic integration connections (migration 9991): provider config and vault-encrypted secrets. Organisation configuration, off by default, like `ext_integration_settings`. |
| intfw_events | LOG | Integration framework event journal (migration 9991): connection test, rotation and enable/disable outcomes. |
| intfw_oauth_states | DELETE | Single-use OAuth state rows (migration 9991): transient, hashed, short-lived; wiped with a reset. |
| map_google_key | KEEP | The Google Maps API key, encrypted, one row (migration 9635): a service credential with no site data, kept like the other integration secrets so the map keeps working after a reset. |
| scim_identities | KEEP | SCIM identity links (migration 4296): the IdP identity behind each provisioned account. Identity evidence. |
| esign_envelopes | KEEP | E-signature envelopes (migration 4296): provider, signers, status, certificate and signed-copy references. Signing evidence. |
| sync_links | KEEP | External-system sync links (migration 4296): local and external ids and versions. Integration history. |
| sync_events | KEEP | External-system sync events (migration 4296): the deduplicated inbound/outbound event log. Integration audit history. |
| jira_sync_runs | KEEP | External tracker sync runs (migration 9625): scheduled and manual sync passes with counts. Integration audit history. |
| releases | KEEP | Releases (migration 4296): version labels, status and target dates. Organisation records. |
| release_items | KEEP | Release items (migration 4296): the work grouped into each release. Organisation records. |
| teams_messages | KEEP | Team chat messages (migration 9619): inbound and outbound channel messages, delivery state and dedup keys. Integration history. |
| teams_meeting_links | KEEP | Teams Graph link per Connect meeting (migration 99986): status, Graph event/meeting ids, join link, recording/transcript/attendance, error. Organisation record, never deleted by a reset. |
| teams_connection_tests | KEEP | Recorded Teams connection tests (migration 99986): ok flag and per-check detail. Evidence, never deleted by a reset. |
| slack_messages | KEEP | Channel chat messages (migrations 9986 + 99959): inbound and outbound channel messages, connection tests, OAuth state rows, delivery state and dedup keys. Integration history. |
| guest_accounts | KEEP | The guest accounts of Settings > Security > Guest access (migration 0872): who may see what and until when. Access control and evidence, never deleted by a reset; the end of a guest is a flag, not a delete. |
| local_credentials | KEEP | Passwords: users sign in as before. |
| user_totp | KEEP | Two-factor secrets and the enforced flag. |
| user_recovery_codes | KEEP | Two-factor recovery codes. |
| auth_known_device | KEEP | New-device email code (0292): devices a user has signed in from. |
| auth_device_challenge | KEEP | New-device email code (0292): pending codes. |
| auth_device_pass | KEEP | New-device email code (0292): one-time passes. |
| auth_device_bypass | KEEP | New-device email code (0292): per-user bypass flags. |
| auth_pending | KEEP | Pending sign-ins (5 minutes, single use); identity, expires by itself. |
| function_dedup_report | KEEP | Trigger/function dedup evidence (migration 99999982): duplicate-to-canonical function mapping and rewritten caller counts. Migration evidence, no site data, never deleted by a reset. |
| idempotency_keys | KEEP | Idempotency-Key entries (migrations 1405, 1406): transient request state, no site data; expires by itself. |
| user_sessions | KEEP | Rows stay; every open session is ended (revoked, reason `project_data_reset`). Safer: nobody keeps a page of deleted data open. |
| record_edit_presence | KEEP | Transient "is editing this record" presence rows; they expire on their own (0345). |
| entity_locks | KEEP | Locks on whole entities (0565); kept like the presence rows: a lock on a removed target is ignored by the screen. |
| entity_column_locks | KEEP | Column locks of entities (0565); kept with the entity locks. |
| email_change_requests | KEEP | Identity requests. |
| phone_change_requests | KEEP | Identity requests. |
| user_invitations | KEEP | Invitations (owner: keep). |
| user_mfa_exemptions | KEEP | Per-user MFA exemptions (migration 0143): identity; the history stays in the Audit Log. |
| me_admin_requests | KEEP | Requests of users to the System Admins (POST /me/notify-admins, migration 0143): people and admin data, and the cooldown of each user. |
| roles | KEEP | Roles. |
| role_default_regions | KEEP | Role defaults. |
| role_default_modules | KEEP | Role defaults. |
| role_aliases | KEEP | Master StaffRole to role mapping (reference data). |
| permission_profiles | KEEP | Permission profiles. |
| permission_grants | KEEP | Grants of the profiles. |
| field_permissions | KEEP | Field-level rules. |
| departments | KEEP | Departments (direct managers and MFA exemptions are columns of `users`). |
| staff_registry_visibility_state | KEEP | Staff registry visibility settings (0142); kept by the `staff` part too (they name roles, groups and users, never a registry row). |
| staff_registry_visibility_fields | KEEP | Staff registry per-field defaults (0142). |
| staff_registry_visibility_entries | KEEP | Staff registry allow/deny entries (0142). |
| sham_context_keys | KEEP | Session-context signing keys. |
| trust_keys | KEEP | Key registry by purpose (migration 12524): purpose, key id, status, provider and rotation dates, never private material. Access configuration and evidence. |
| trust_activation_secrets | KEEP | Sealed trust activation secrets (migration 12524): AES-GCM sealed HSM/KMS credential and VC signing key, definer doors only, wipe deletes the row. Access configuration. |
| oauth_service_clients | KEEP | OAuth client-credentials service clients (migration 12524): name, secret hash, scopes, quota and revocation. Access control and evidence, like `api_tokens`; the hash is verified definer-only. |
| mobile_device_revocations | KEEP | Revoked mobile devices and their sealed-queue wipe reports (migration 12524). Identity evidence. |

### Optional parts (KEEP unless chosen)

KEEP in "everything" and in every scope without the part; with the part, the action of the last column.

| Table | Decision | With the part |
|---|---|---|
| users | KEEP unless `users` | Deactivated (status `disabled`), never deleted; the System Admins, the break-glass account, the requester, the approver and the runner never. |
| user_role_assignments | KEEP unless `roles` | Deleted. |
| user_role_assignment_regions | KEEP unless `roles` | Deleted. |
| user_role_assignment_modules | KEEP unless `roles` | Deleted. |
| user_role_assignment_profiles | KEEP unless `roles` | Deleted (the profiles themselves stay). |
| user_role_assignment_projects | KEEP unless `roles` | Deleted (the assignment project scope, 12312). |
| delegations | KEEP unless `roles` | Deleted. |
| delegation_grants | KEEP unless `roles` | Deleted. |
| delegation_regions | KEEP unless `roles` | Deleted. |
| groups | KEEP unless `roles` | Deleted, but a System Admins group, and a group the matrix or a staff visibility entry names (emptied). |
| group_members | KEEP unless `roles` | Deleted, but the members of a System Admins group. |
| staff_registry | KEEP unless `staff` | Deleted (the guard lets only the running reset through). |
| absences | KEEP unless `staff` | Deleted. |

### Configuration (KEEP)

| Table | Decision | Reason |
|---|---|---|
| ai_eval_schedule | KEEP | Carrier #4544 table: configuration/state, kept by a reset. |
| om_bridge_subscriptions | KEEP | Carrier #4544 table: configuration/state, kept by a reset. |
| om_agent_state | KEEP | Carrier #4544 table: configuration/state, kept by a reset. |
| om_connector_sources | KEEP | Carrier #4544 table: configuration/state, kept by a reset. |
| calendar_links | KEEP | Carrier #4544 table: configuration/state, kept by a reset. |
| audit_anchor_state | KEEP | Carrier #4544 table: configuration/state, kept by a reset. |
| itsm_sync_state | KEEP | Carrier #4544 table: configuration/state, kept by a reset. |
| pmo_gate_presets | KEEP | Carrier #4542 table: configuration/state, kept by a reset. |
| pmo_content_library | KEEP | Carrier #4542 table: configuration/state, kept by a reset. |
| wbs_template_nodes | KEEP | Carrier #4542 table: configuration/state, kept by a reset. |
| wbs_templates | KEEP | Carrier #4542 table: configuration/state, kept by a reset. |
| activation_pack_items | KEEP | Carrier #4542 table: configuration/state, kept by a reset. |
| activation_packs | KEEP | Carrier #4542 table: configuration/state, kept by a reset. |
| entity_link_registry | KEEP | Carrier #4537 table: configuration/state, kept by a reset. |
| polymorphic_ref_registry | KEEP | Carrier #4537 table: configuration/state, kept by a reset. |
| register_field_targets | KEEP | Carrier #4537 table: configuration/state, kept by a reset. |
| data_subject_requests | KEEP | Carrier #4545 table: configuration/state, kept by a reset. |
| personal_data_map | KEEP | Carrier #4545 table: configuration/state, kept by a reset. |
| siem_cursor | KEEP | Carrier #4545 table: configuration/state, kept by a reset. |
| report_source_stats | Cached source freshness/quality metrics (migration 10321); report governance configuration, kept. |
| report_certifications | Certified reports and their terms (migration 10321); kept. |
| report_certification_log | Certification history (migration 10321); kept. |
| report_lineage_snapshots | Lineage snapshot per report run (migration 10321); kept. |
| report_definition_versions | Report definition versions and approval state (migration 11711); kept. |
| report_definition_version_log | Definition version history (migration 11711); kept. |
| report_source_quality_history | Source quality history for the monitor (migration 11711); kept. |
| workflow_definitions | KEEP | Workflow versions. |
| marketplace_releases | KEEP | FT-32 PART 2 (9401): release records (fingerprint, scan, compatibility, snapshot) are audit evidence. |
| connect_mobile_build_files | KEEP | Mobile activation completion (9985): registered build files are release records, audit evidence like marketplace_releases. |
| connect_mobile_build_tokens | KEEP | Mobile activation completion (9985): one-time build tokens, hash only, are access evidence; kept like api_tokens. |
| marketplace_requests | KEEP | FT-32 PART 2 (9402): request, decision and apply history is audit evidence. |
| marketplace_package_links | KEEP | Installed-package links (999506): package/register/installer/release linkage is configuration and audit evidence like marketplace_releases. |
| field_form_photos | KEEP | Photos of the check items of a filled field form (1507), one JPEG per item; kept in the keep list of data_reset_plan() by migration 1507. |
| field_form_qc_points | KEEP | KCP/Smart QC control points of a filled field form (1510), one row per point with its result, decision and Snag/NCR links; kept in the keep list of data_reset_plan() by migration 1510. |
| integration_links, integration_connectors | KEEP | ERP linkage (9569): the links and their policies are configuration. |
| integration_identities | KEEP | ERP linkage (9569): machine identities (hashes only, never secrets) are configuration; a reset revokes nothing. |
| integration_value_maps | KEEP | ERP linkage (9570): value, currency and unit translations are configuration of the link. |
| integration_conflicts | KEEP | ERP linkage (9570): the conflict ledger (pick, who, when) is audit evidence. |
| integration_runs | KEEP | ERP linkage (9570): run history (started, finished, counters, error) is audit evidence. |
| integration_record_refs | MIXED with its record | ERP linkage (9571): the external key of a record goes with the part of that record. |
| integration_field_provenance | MIXED with its record | ERP linkage (9571): field provenance goes with the part of its record. |
| integration_outbox | DELETE with imports | ERP linkage (9572): the outbox is operational queue state, emptied with the imports part. |
| integration_deliveries | KEEP | ERP linkage (9574): delivery history (what went where, when, with which result) is audit evidence. |
| integration_edi_templates | KEEP | ERP linkage (9578): the data-defined templates are configuration. |
| integration_attachments | MIXED with its record | ERP linkage (9578): the attachment crossing log goes with the part of its record. |
| integration_subscriptions | KEEP | ERP linkage (9579): event subscriptions are configuration of the link. |
| integration_field_ownership | KEEP | ERP linkage (9780): which side owns a field (owner, warn-on-edit) is configuration of the link. |
| field_form_submissions | KEEP | Forms filled in Field mode (1496), one row per client_id; kept in the keep list of data_reset_plan() by migration 1496. |
| mail_accounts | KEEP | Mail accounts (2200): a reset of operational data does not touch mail. |
| mail_account_secrets | KEEP | Mail account credentials (2200): kept with mail_accounts. |
| mail_messages | KEEP | Synced mail messages (2200): kept with mail_accounts. |
| mail_message_attachments | KEEP | Attachments of synced mail (2200): kept with mail_accounts. |
| mail_sync_log | KEEP | Mail sync history (2200): kept with mail_accounts. |
| mail_shared_inboxes | KEEP | Shared inboxes (2200): kept with mail_accounts. |
| mail_shared_members | KEEP | Shared inbox membership (2200): kept with mail_accounts. |
| mail_shared_items | KEEP | Shared mail items (2200): kept with mail_accounts. |
| report_deliveries | KEEP | Report Center delivery log (8401): audit evidence of what was sent. |
| report_delivery_recipients | KEEP | Recipients of each report delivery (8401): kept with report_deliveries. |
| report_schedules | KEEP | Report Center schedules (8402): report configuration, never deleted. |
| report_delivery_contacts | KEEP | Company-contact delivery log (8404): kept with report_deliveries. |
| mail_attachments | KEEP | Stored mail files (8405): kept with the mail log (mail_outbox is KEEP). |
| goals | KEEP | Goals (I-7, migration 4245): company configuration. |
| goal_key_results | KEEP | Key results of the goals. |
| goal_links | KEEP | Links of the goals. |
| workflow_streams | KEEP | Streams of a version. |
| workflow_views | KEEP | Stream views. |
| workflow_view_members | KEEP | Stream view members. |
| stage_definitions | KEEP | Milestones. |
| task_definitions | KEEP | Task definitions. |
| task_predecessors | KEEP | Task dependencies. |
| phase_gate_rules | KEEP | Gates and their conditions. |
| scenario_task_rules | KEEP | Scenario applicability rules. |
| scenario_rule_state | KEEP | Version counter of those rules. |
| sla_rules | KEEP | SLA rules. |
| sla_rule_sets | KEEP | SLA rule set versions. |
| sla_rule_set_items | KEEP | SLA rule set items. |
| approval_quorum_policies | KEEP | Approval quorum policies (N-of-M, parallel branches, value bands; migration 9120): configuration, like the SLA rules. |
| vendor_sla_rules | KEEP | Contractor/vendor SLA rules (migration 9120): configuration; the parties they name are master data and stay. |
| alert_rules | KEEP | If/then alert rules (configuration, 0342). |
| report_delivery_subscriptions | KEEP | Delivery subscriptions (migration 11712): a subscriber's own cadence, format, channel, digest and saved-layout descriptor for a report, design or pack. Door table; hidden, never deleted. |
| register_link_fills | KEEP | Link fill rules (0772): which field of an approved record fills the empty field of the record it links to. Configuration, seeded empty. |
| job_registry | KEEP | The named ticks of the scheduler loop (1097): configuration, a tick is switched off and never deleted. |
| link_triggers | KEEP | Cross-module link triggers (0629): configuration, one row per link field and rule. |
| automation_flows | KEEP | Automation rules (configuration, 4297): one rule = trigger + conditions + actions, a Settings row a System Admin manages; rules start OFF. |
| ai_provider | KEEP | AI foundation (1661): the encrypted provider keys, one row per provider (local, external). |
| ai_calls | KEEP | AI foundation (1661): the per-use audit of AI calls (who, feature, provider and model actually used, byte counts, status; prompt text only while keep_text is on). Door table, written only by ai_call_begin()/ai_call_finish(); rows older than ai.config retention_days are deleted by the daily sweep ai_retention (1662). |
| ai_feedback | KEEP | AI governance (9937): one up/down rating per user per AI call, only while governance.feedback is on. |
| ai_eval_runs | KEEP | AI governance (9937): recorded golden-set evaluation runs gating model/prompt activation. |
| ai_eval_reviews | KEEP | AI governance (9937): borderline evaluation failures queued for human review. |
| ai_saved_answers | KEEP | Saved AI answers (migration 9589): the title, question, answer and cited records a person chose to keep as a report. Definer-only, read and written through ai_answer_* doors for the owner; kept by a reset like ai_calls. |
| ai_write_keys | KEEP | AI write (2020): the encrypted write token, one row per scope (draft_records, comments, status_moves, documents). |
| ai_write_requests | KEEP | AI write (2020): the audit of every AI write proposal and its outcome (who, scope, kind, target, payload, dry-run, approval, result). Door table, written only by the ai_write_* doors. |
| ai_governance_reviews | KEEP | AI write governance (9661): one row per monthly governance review (what was checked, by whom, the findings). Door table, written only by governance_review_mark(); never deleted by the product and exempt from the retention sweep. |
| audit_log_archive | KEEP | Audit log retention (1844): the exported prefix of the audit log past its retention window (compliance archive); append-only, written only by log_purge_audit_log, read through audit_archive_read (System Admin, audited). |
| ai_ask_sessions | DELETE | Ask memory (9734): a short multi-turn ask session; personal working memory, never configuration - wiped with the notifications part (and on every full reset). The daily ai_ask_memory sweep removes the expired (24 hours after the last turn). Door table, no app grant. |
| ai_ask_turns | DELETE | Ask memory (9734): the turns of a session (question, answer, sources; redact[] applied before storage). Goes with its session (cascade). |
| ai_semantic_chunks | DELETE | Semantic index (9735): the embeddings chunks (derived data; masked fields omitted and redact[] applied at ingest) - wiped on every reset, rebuilt by the ingestion ticks. Door table, no app grant. |
| ai_semantic_state | DELETE | Semantic index (9735): the per-source ingestion watermarks and last-run state - wiped on every reset; the ticks re-seed the rows on their next run. |
| ai_visual_inspections | DELETE | AI visual-inspection requests and drafts (12234, ISDP-09): working review data, wiped on every reset; the quality photos themselves are untouched. Door table, no app grant. |
| register_links | KEEP | Declared links between registers (configuration, 0409): one row per link field. |
| link_types | KEEP | The kinds of link between two records (0922, FR-2): configuration, edited in Settings through admin_save_link_type, with a reason and an audit row. |
| record_links | KEEP | The record-to-record link mirror (0922, FR-2): derived from the declared register links and kept current by a trigger; a reset deletes register records and the trigger drops their links, so nothing is cleared here. |
| alert_rule_fires | LOG | Alert-rule firing journal: one row per rule, period and target (0342). |
| pmo_dashboards | KEEP | Dashboards created from a PMO template (10285). |
| pmo_user_prefs | KEEP | Per-user PMO prefs: favourite dashboard, PMO role, last filter (10286). |
| initiation_ai_drafts | LOG | Saved initiation AI drafts (migration 12223); they follow their project/initiation card and are never official records. |
| report_alert_hits | LOG | Report and PMO alert hits (migration 0900): one row per fired alert mode, rule, target and period, with its channels, recipients and status. |
| sla_master_columns | KEEP | SLA to Master column map (reference). |
| sla_e2e_bounds | KEEP | The three fixed end-to-end CW bounds E2E-B1 / B2 / B3 (D40, 5080): configuration. |
| sla_e2e_state | KEEP | Version of the end-to-end CW bounds (5080): configuration. |
| pmo_fx_rates | KEEP | The FX rates of PMO finance (migration 9613): the rate of a currency pair on a day, shared reference data, never deleted by a reset. |
| link_trigger_proposals | LOG | Proposals made by the link triggers (0629): a journal, one row per source version and rule. |
| automation_event_outbox | LOG | Transactional event outbox (4297, P4): one row per canonical occurrence across layers, with attempts/backoff/dead state; drained by the automation job. |
| automation_flow_fires | LOG | Automation-rule firing journal: one fire per rule, period key and target (4297), as alert_rule_fires. |
| governance_automation_runs | LOG | Governance automation journal: one claim per kind, target and period (10930); settings stay in `settings`. |
| work_calendars | KEEP | Calendar (weekend). |
| holidays | KEEP | Holidays. |
| dlp_versions | KEEP | Versions of the Defects Liability Period months (migration 0145): configuration; a PAC keeps the version in force on its date. |
| weight_sets | KEEP | Project Status weight sets. |
| weight_activities | KEEP | Weights per activity. |
| weight_items | KEEP | Weights per item. |
| list_catalogues | KEEP | Dropdown lists. |
| bi_tombstones | KEEP | BI feed tombstones (1842): one row per deleted source row, so an incremental read can report deletions; written only by the bi_feed job. |
| entity_kinds | KEEP | The entity kinds catalogue (Settings > Records). |
| guarded_keys_registry | KEEP | Guarded settings keys inventory (9999991): configuration. |
| polymorphic_ref_registry | KEEP | Polymorphic reference pairs registry (9999991/9999992): configuration. |
| record_lineage_edges | KEEP | Record lineage edges (9999992): audit evidence, kept like record_links. |
| fk_closure_report | KEEP | FK closure candidate report (99999983): configuration/report. |
| entity_table_classification | KEEP | Table classification registry (99999983): configuration/report. |
| entity_link_registry | KEEP | Entity link disposition registry (99999983): configuration/report. |
| check_closure_report | KEEP | CHECK closure report (99999983): configuration/report. |
| link_types | KEEP | The kinds of record link (Settings > Registers > Link types). |
| record_links | KEEP | The derived mirror of record links; the trigger on a deleted record removes its links. |
| file_sources | KEEP | The owner tables of stored files (Settings > Registers > File sources). |
| list_values | KEEP | List values. |
| field_definitions | KEEP | Custom field definitions. |
| field_list_values | KEEP | Custom field list values. |
| field_set_versions | KEEP | Field set version counters (template regeneration). |
| document_types | KEEP | Document Library definitions. |
| document_type_versions | KEEP | Published Document Library versions. |
| document_type_drafts | KEEP | Unpublished library drafts (configuration in progress). |
| document_type_placements | KEEP | Where a document type applies. |
| document_blank_forms | KEEP | Blank forms (their stored files stay). |
| library_form_templates | KEEP | The document forms of Library > Forms and their versions (W5, migration 0151): configuration. |
| template_definitions | KEEP | Templates. |
| template_versions | KEEP | Template versions (their stored files stay). |
| template_parts | KEEP | Sheet names of TPL-MASTER. |
| template_task_fields | KEEP | Task fields of stream templates. |
| template_task_rules | KEEP | Task template rules. |
| matrix_cells | KEEP | Responsibility Matrix rows. |
| matrix_cell_assignees | KEEP | Matrix holders. |
| matrix_state | KEEP | Matrix revision (ETag). |
| settings | KEEP | All settings, UI identity, notification policy, the Daily Plan settings (`daily_plan.settings`, migration 0149) and `table.display` (the Display defaults of the site-data tables, migration 0148, W8: configuration; no new table) included. |
| nav_item_catalogue | KEEP | Menu keys. |
| master_columns | KEEP | Master columns. |
| master_header_aliases | KEEP | Accepted Master header aliases. |
| import_column_mappings | KEEP | Learned import column mappings per profile (migration 10960, classified by 10961): header-to-field configuration with confirmation counts, no site or record data; kept like the accepted Master header aliases so imports keep mapping themselves after a reset. |
| commercial_checklist_items | KEEP | Commercial checklist steps of Client Setup (migration 10870): client configuration from sale to operation, no project data. |
| gis_layers | KEEP | GIS layer definitions (migration 12308): seeded layer configuration the admin edits, kept like the other configuration tables so the map layers survive a reset. |
| regions | KEEP | Regions (seed). |
| projects | KEEP | Projects (2640 seed `program`): configuration, row-level security on and forced; the carrier of the project access scope. |
| pmo_portfolios | KEEP | PMO portfolios (9643): portfolio configuration, kept with the projects. |
| pmo_portfolio_projects | DELETE | PMO portfolio membership of projects (9643). |
| pmo_portfolio_members | KEEP | PMO portfolio members and levels (9643). |
| pmo_strategies | KEEP | PMO strategies (9644): configuration. |
| pmo_strategy_goals | KEEP | PMO strategy-to-goal links (9644). |
| pmo_rebalance_runs | DELETE | PMO rebalance runs (9644): operational records. |
| pmo_rebalance_items | DELETE | PMO rebalance items (9644). |
| pmo_terminations | DELETE | PMO project terminations (9644): operational records. |
| pmo_termination_steps | DELETE | PMO termination steps (9644). |
| pmo_metric_definitions | KEEP | PMO metrics dictionary (9645): the single source of metric definitions, configuration. |
| pmo_metric_inputs | KEEP | PMO metric inputs (9645): dictionary configuration, kept with pmo_metric_definitions. |
| pmo_metric_values | DELETE | PMO computed metric values (9645): snapshots, removed with the sites part. |
| pmo_benefit_goal_links | DELETE | PMO benefit-to-goal links (9646): operational records. |
| pmo_business_cases | DELETE | PMO business cases and PIR records (11624): operational records. |
| pmo_ai_drafts | DELETE | AI drafts for business cases, plans and documents (11624): operational records. |
| pmo_workforce_plan | DELETE | PMO workforce plan rows by skill and period (11621): operational records. |
| pmo_reprioritization_decision | DELETE | PMO dynamic reprioritization decisions (11621): operational records. |
| pmo_stage_gate_definitions | KEEP | PMO stage gate definitions (9795): governance configuration. |
| pmo_stage_gate_decisions | KEEP | PMO stage gate decisions (9795): decision audit trail. |
| pmo_maturity_levels | KEEP | PMO maturity ladder levels (9795): configuration. |
| pmo_maturity_assessments | KEEP | PMO maturity assessments (9795): governance records. |
| pmo_gate_assurance | DELETE | PMO gate assurance register (11620): operational records. |
| pmo_decision_register | DELETE | PMO unified decision register (11620): operational records. |
| pmo_business_cases | DELETE | PMO business cases (11720): operational records, deleted with the sites part. |
| pmo_readiness_assessments | DELETE | PMO readiness assessments (11720): operational records, deleted with the sites part. |
| pmo_reprioritization_proposals | DELETE | PMO reprioritization proposals (11720): operational records, deleted with the sites part. |
| project_members | KEEP | Who belongs to which project and each user's default project (7226): configuration, row-level security on and forced. The reset role holds SELECT and UPDATE on it for the `LOCK ... IN SHARE MODE` of the plan. |
| project_portfolios | KEEP | Portfolios (9343): named groups of projects. Configuration, seeded empty; the rollup one layer up reads them. |
| project_portfolio_projects | KEEP | Which project is in which portfolio (9343). Configuration with its portfolio. |
| region_aliases | KEEP | Region aliases (reference). |
| register_definitions | KEEP | Registers. |
| register_fields | KEEP | Register columns. |
| register_sections | KEEP | Register form sections. |
| register_task_sources | KEEP | Register to task date sources. |
| register_column_locks | KEEP | Column locks of register fields (configuration, not records). |
| structure_proposals | KEEP | Proposals to change the structure of a register through a modified template (configuration history, not records). |
| task_field_sources | KEEP | Task fields fed by registers. |
| permit_types | KEEP | Permit types. |
| snag_types | KEEP | Snag types and photo rules. |
| snag_severities | KEEP | Snag severities. |
| doc_sequences | KEEP | Numbering sequences. |
| doc_sequence_counters | KEEP | Counters: kept so a number is never issued twice ("Numbers are never reused"). |
| doc_number_issues | KEEP | Every number issued, also of deleted forms: kept so a number is never reused. |
| warehouse_items | KEEP | Warehouse item master. |
| warehouse_item_need_rules | KEEP | Design-based need rules. |
| warehouse_region_vendors | KEEP | Setting tblRegionVendor. |
| as_built_items | KEEP | As-Built item list. |
| as_built_type_sources | KEEP | As-Built item groups. |
| contractor_rules | KEEP | Contractors register settings. |
| scope_flags | KEEP | Workflow scope flags (Settings > Workflow). |
| scope_flag_state | KEEP | Scope flags version. |
| company_score_custom | KEEP | Custom company score factors (settings). |
| external_party_type_map | KEEP | Company Type to party type map. |
| team_specializations | KEEP | Team specializations. |
| team_scope_match | KEEP | Team scope rules. |
| team_scope_match_groups | KEEP | Team scope rules. |
| team_scope_match_meta | KEEP | Team scope rules version. |
| team_scope_match_scopes | KEEP | Team scope rules. |
| data_reset_marker | KEEP | The marker of a running reset (migration 0146): empty outside the reset's own transaction. |
| settings_scoped | KEEP | Scoped settings (system, project, user, device), migration 9152: configuration, kept by a reset. |
| settings_credential_rotations | KEEP | SET-05 credential rotation closure state (migration 12930): which settings keys were rotated and when, over the append-only audit rows; configuration, kept by a reset. |
| pmo_financial_periods | KEEP | The financial periods (close freezes, never deletes). |
| pmo_person_rates | KEEP | One hourly rate per person. |
| search_corpora | KEEP | Search corpus registry (engine package H): configuration. |
| score_profiles | KEEP | Score profiles and bands (engine package H): configuration. |
| score_factors | KEEP | Score factors (engine package H): configuration. |
| contract_schemas | KEEP | Contract schema registry (engine package H): configuration. |
| contract_schema_versions | KEEP | Contract schema versions (engine package H): configuration history. |
| label_catalogue | KEEP | Label catalogue (engine package H): configuration. |
| attachment_profiles | KEEP | Attachment profiles (engine package H): configuration. |
| attachment_owner_registry | KEEP | Attachment owner registry (9999995): the 9 owner patterns, storage prefix and retention per pattern; configuration, kept like attachment_profiles. |
| attachment_records | KEEP | Unified attachment store (9999997): mirrors the owner tables through the sync trigger, so rows follow their owners; a reset keeps the store and deleted owners remove their rows through the trigger. |
| escalation_events | KEEP | Escalation engine ledger (9999993): one row per ladder tick with outcome and dedupe key; log, archived/purged by its retention class, kept like job_runs. |
| retention_policies | KEEP | Retention policies (9999993): per-table retention class and days; configuration. |
| job_schedule_state | KEEP | Unified scheduler state (9999993): lease, next run and outcome per job code; kept like job_registry. |
| settings_registry | KEEP | The central settings catalogue (group, kind, default, owner door, screen), migration 9639: configuration, kept by a reset. |
| projects | KEEP | Projects (2640): reference data, the same kind as regions; written by the migration role and the seed path only; kept in the keep list of data_reset_plan(). |
| project_members | KEEP | Project membership (7226): which user belongs to which project; kept with projects. |
| project_portfolios | KEEP | Portfolios (9343): configuration; kept in the keep list of data_reset_plan(). |
| project_portfolio_projects | KEEP | The projects of a portfolio (9343): kept with project_portfolios. |
| kb_articles | KEEP | Knowledge base articles (N-135, migration 2730): curated SOP/wiki content, kept by a reset. |
| kb_article_revisions | KEEP | Knowledge base article revisions (N-135, migration 2730): the version history of every article, kept by a reset. |
| kb_article_files | KEEP | Knowledge base article file links (N-135, migration 2730): the files attached to articles, kept by a reset. |

### Master data of companies, between users, preferences (KEEP)

| Table | Decision | Reason |
|---|---|---|
| external_parties | KEEP | The company list (written by the approval of Contractors records). |
| external_party_contracts | KEEP | Company contracts (see Open). |
| external_teams | KEEP | Company and internal teams. |
| external_team_specializations | KEEP | Team specializations. |
| external_portal_members | KEEP | Portal workspace membership (12730): which external account is bound to which company; access control, never deleted by a reset. |
| external_portal_companies | KEEP | Portal company suspension state (12730); access control evidence. |
| external_portal_date_requests | KEEP | Portal date proposals and their approval state (12730); evidence kept with the assignments. |
| external_portal_download_links | KEEP | Portal signed download links, hash only (12730); kept with the portal evidence. |
| external_portal_audit | KEEP | Portal workspace audit trail (12730); append-only evidence. |
| contractor_alerts_sent | KEEP | Dedup of contractor alerts (certificate expiry, order mismatch); harmless, see Open. |
| task_sla_choices | KEEP | The explicit no-SLA choice per task code (configuration, 0170). |
| issue_task_map | KEEP | The task to issue category and reason map (configuration, 0171). |
| messages | KEEP | Messages between users (append-only). |
| message_threads | KEEP | Message threads. |
| message_participants | KEEP | Thread participants. |
| message_attachments | KEEP | Message attachment records: name, type, size, uploader (2100, written only through the message doors). |
| message_links | KEEP | Links from a message to a site, register or record (2100). |
| message_task_proposals | KEEP | Task proposals made from a message thread (2895): conversation records, kept with the messages. |
| message_versions | KEEP | Earlier versions of an edited message (2100). |
| message_reads | KEEP | Per-user read marks of a message (2100). |
| message_thread_prefs | KEEP | Per-user thread mute and mute-until (2110). |
| message_reactions | KEEP | One emoji reaction per person per message (8067): kept with their messages. |
| message_pins | KEEP | A message pin in a thread's Pinned panel (8069): kept with its message. |
| link_previews | KEEP | The global link-preview cache (8074): one row per URL, kept like the messages it serves. |
| message_link_hides | KEEP | A sender's per-link preview removal (8074): kept with its message. |
| message_drafts | KEEP | An unsent message draft, one per thread per author (8077, personal): kept with its thread; a send clears it, a reset does not. |
| external_channel_invites | KEEP | An external-channel guest invite (8078): the invited email, who invited, and the accept/revoke state; kept with its channel. The token itself is never stored. |
| ask_threads | KEEP | An Ask assistant conversation, per person and private (8080): kept with its asker; the retention sweep drops old ones, a reset does not. |
| ask_messages | KEEP | A question or a cited answer in an Ask conversation (8080): kept with its thread; the retention sweep drops old ones, a reset does not. |
| ask_saved_chats | KEEP | A saved Ask chat, per person (3240): kept with its owner; expiry drops old ones, a reset does not. |
| ask_chat_shares | KEEP | A permission-scoped share of a saved Ask chat (11986): kept with its chat. |
| message_reports | KEEP | Connect advanced (8082): kept with its thread/meeting/owner. |
| connect_ediscovery_exports | KEEP | Connect advanced (8082): kept with its thread/meeting/owner. |
| connect_dlp_events | KEEP | Connect advanced (8082): kept with its thread/meeting/owner. |
| connect_meeting_artifacts | KEEP | Connect advanced (8082): kept with its thread/meeting/owner. |
| connect_meeting_action_items | KEEP | Connect advanced (8082): kept with its thread/meeting/owner. |
| connect_thread_contexts | KEEP | Connect advanced (8082): kept with its thread/meeting/owner. |
| connect_e2e_keys | KEEP | Connect advanced (8082): kept with its thread/meeting/owner. |
| connect_moderation_actions | KEEP | Connect advanced completion (8083): kept with its user/report. |
| connect_meetings | KEEP | Meetings: title, time, optional site (the site link is set to null if the site goes), join link, minutes (2120). Communication, kept like messages. |
| connect_meeting_participants | KEEP | Meeting participants and their answers (2120). |
| connect_meeting_decisions | KEEP | Decisions recorded on a meeting (2120). |
| user_presence | KEEP | Per-user status and status message (2120, personal). |
| announcements | KEEP | Announcements. |
| announcement_targets | KEEP | Announcement targets. |
| announcement_recipients | KEEP | Announcement recipients. |
| announcement_responses | KEEP | Answers (append-only). |
| email_in_drafts | KEEP | Inbound mail staged for review (0901). Discarding one is a review decision, not a reset. |
| saved_views | KEEP | Saved views (user preferences). |
| governance_scope_policies | KEEP | Governance tailoring scope policies (configuration). |
| agile_sprints | DELETE | Multi-methodology sprints (project delivery data). |
| agile_releases | DELETE | Multi-methodology releases and handover links (project delivery data). |
| agile_work_items | DELETE | Multi-methodology backlog/board work items (project delivery data). |
| agile_work_item_events | DELETE | Immutable Agile work-item history (project delivery data). |
| project_methodology_roles | DELETE | Per-project methodology role assignments (project delivery data). |
| methodology_ceremony_links | DELETE | Ceremony links to Connect meetings (project delivery data). |
| methodology_ceremony_outputs | DELETE | Ceremony outputs and conversions (project delivery data). |
| handover_batches | DELETE | PAC/DLP/FAC handover batches (project delivery data). |
| custody_transfers | DELETE | Custody transfers of handover batches (project delivery data). |
| steering_methodology_ai_decisions | DELETE | Local AI suggestion decisions (project delivery data). |
| report_layouts | KEEP | Per-user report layouts (10101, user preferences). |
| report_external_sources | KEEP | Report Center external data sources (10102): organisation configuration and sealed secret, kept like ext_integration_settings. |
| portfolios | KEEP | FT-02 (migration 4253): named groupings of sites for leadership roll-up; owned by users, who are deactivated, never deleted. |
| portfolio_sites | KEEP | FT-02 (migration 4253): the sites of a portfolio with their priority and owner; a row still goes with its site by the cascade. |
| portfolio_status_updates | KEEP | FT-02 (migration 4253): weekly status updates posted on a portfolio (audit evidence). |
| report_designs | KEEP | Saved Report Center designs (8626): the options of one report, kept like saved views. |
| report_shares | KEEP | Report Center public links (8628): the saved snapshot and the expiring link of a report; evidence of what was shared, never deleted by a reset. |
| intake_forms | KEEP | Public intake forms (configuration, token stored as a hash; 0730). |
| intake_submissions | KEEP | Public intake submissions log (sender hash, reporter name and contact; 0730). |
| home_view_pins | KEEP | Saved views pinned as home dashboard cards (personal display preference, 0344). |
| saved_view_versions | KEEP | Saved view history (append-only). |
| saved_view_targets | KEEP | Saved view sharing. |
| saved_view_region_targets | KEEP | Saved view sharing. |
| document_grid_views | KEEP | Personal column layout of the documents grid. |
| report_schedules | KEEP | Report Center schedules (8402): configuration of the user, like saved views. Removing a schedule only hides it; the runs stay in the delivery log. |
| dashboard_share_links | KEEP | Dashboard share links (0561): kept like saved views - a link grants nothing by itself and the opener always sees their own data. Row-level security since 1120 (read by exact token only); the plan is unchanged. |
| report_role_depth | KEEP | Report Center role depth (10140, P1-13): which intelligence domains each PMO role level sees, how deep it drills, whether variances and audit show. Access configuration. |
| report_engine_reconciliation | KEEP | Single-engine reconciliation registry (10140, P1-14): every Center report mapped to one PMO-09 dictionary metric, with its check status. Reconciliation evidence. |

| slack_workspaces | KEEP | Slack workspaces (4268): the connection configuration survives a data reset, like github_repos. |
| slack_user_links | KEEP | Slack user links (4268): kept with slack_workspaces - a link is identity, not site data. |
| slack_created_records | KEEP | Records created from Slack messages (4268): the audit trail of what a Slack message made. |

### Logs (KEEP, append-only)

| Table | Decision | Reason |
|---|---|---|
| itsm_webhook_nonces | LOG | Carrier #4544 table: append-only operational log, kept by a reset. |
| connector_acceptance_runs | LOG | Carrier #4544 table: append-only operational log, kept by a reset. |
| activation_pack_runs | LOG | Carrier #4542 table: append-only operational log, kept by a reset. |
| engine_family_merges | LOG | Carrier #4537 table: append-only operational log, kept by a reset. |
| rel_cascade_conversions | LOG | Carrier #4537 table: append-only operational log, kept by a reset. |
| perf_budget_runs | LOG | Carrier #4545 table: append-only operational log, kept by a reset. |
| retention_runs | LOG | Carrier #4545 table: append-only operational log, kept by a reset. |
| audit_log | KEEP | Audit Log, kept `logs.retention.audit_log_days` (default and floor 365, migration 1844); the expired prefix is archived to `audit_log_archive` before the purge. A reset deletes nothing; grows by the reset row only. |
| audit_log_chain | KEEP | Its hash chain. Grows by the reset row only. |
| audit_field_changes | KEEP | Field-level rows of the Audit Log. |
| security_log | KEEP | Sign-in and security log. Grows by one `session_ended` row per ended session. |
| security_log_chain | KEEP | Its hash chain. |
| log_chain_heads | KEEP | Heads of both chains (they move forward). |
| log_integrity_runs | KEEP | Integrity check runs. |
| system_log | KEEP | System/Error Log. |
| security_alerts | KEEP | Security alerts. |
| security_alert_state | KEEP | Alert state. |
| automation_silent_alerts | KEEP | Silent-failure alert state and history (migration 99962): one row per kind and subject, open or resolved, like security_alerts; a reset never deletes it. |
| automation_event_coverage_registry | KEEP | Event Coverage Registry (migration 99965): the seeded coverage contract naming every core unit, its events and its emitter, configuration like automation_flows; a reset never deletes it. |
| job_runs | KEEP | Job runs (append-only). |
| deployments | KEEP | Deployment log. |
| mail_outbox | KEEP | Outgoing mail log with its own retention purge; see Open. |
| outbound_channels | KEEP | Settings of the messenger channels (WhatsApp, SMS, Telegram, mock): on or off, sender, templates, retry, and the encrypted key. Configuration, like `outbound_destinations`. |
| status_transitions | KEEP | Approved state transitions (append-only by design, derived from step ledgers); see Open. |
| status_updates | KEEP | Weekly status updates by region or team (append-only by design, never removed); see Open. |
| data_reset_requests | KEEP | The requests of the Settings reset (migration 0146): who asked, who approved, who ran, the backup, the result. Evidence, never deleted. |
| data_reset_request_files | KEEP | The files of each Settings reset and where they went (moved, missing, refused). Evidence, never deleted. |
| client_error_reports | KEEP | The client error receiver store (migration 9113): sanitised reports from signed-in sessions, fingerprinted and counted for the threshold alerts. Operational evidence, never deleted. |
| client_error_alerts | KEEP | The deduplicated client error alerts and their acknowledgements (migration 9113). Operational evidence, never deleted. |
| api_perf_samples | KEEP | Server-side API performance samples (migration 9612): safe labels only (method, route template, status class, timings, query counts). Operational evidence, purged by its own retention job. |
| api_perf_alerts | KEEP | Aggregated API performance alerts and their acknowledgements (migration 9612): regression, N+1 and query-budget breaches. Operational evidence, never deleted while open. |
| report_deliveries | KEEP | The Report Center delivery log (8401): who was sent what and when, with the saved figures. Evidence of what left the system, never deleted. |
| report_delivery_recipients | KEEP | The recipients of each report delivery (8401); part of the same evidence. |
| report_delivery_contacts | KEEP | The company contacts of each report delivery (8404), with the address as it was when sent; part of the same evidence. |
| mail_attachments | KEEP | The one file stored with a queued report mail to a company contact (8405); follows `mail_outbox`, which is KEEP, and goes with its mail at the retention purge. |
| inbound_requests | KEEP | Received inbound pushes and their retry state (append-only). |
| legal_holds | KEEP | The legal holds of Documents (migration 1370): who placed and who released each hold, when and why. Evidence, never deleted by a reset. While any hold is active a real reset is refused (a dry run is not). Written only by the definer doors `legal_hold_place` and `legal_hold_release`. |
| inbound_proposals | KEEP | Inbound intake proposals log (4085, append-only). |
| inbound_files | KEEP | Held inbound files log (4086, append-only). |
| data_quality_snapshots | KEEP | Daily Data quality board snapshots (migration 10521): one count per check per day, append-only derived history; a reset never deletes them. |
| data_quality_alerts | KEEP | Data quality threshold alerts (migration 10521): append-only alert history, like security_alerts. |
| data_quality_anomalies | KEEP | Data quality anomaly history (migration 10522): append-only, like security_alerts. |
| report_layout_designs | KEEP | Report layout designs (migration 10280): the author's own layout, like a saved view. |

### MIXED

| Table | Kept rows | Reason |
|---|---|---|
| register_records | kept records (Contractors register; Car Dispatcher `vehicle`) | Companies, teams, contracts and vehicles are master data; every other record (procurement, GECOL, HLC, permits, warehouse, quality, issues, risks, change control, readiness, as-built, meetings, deliverables, dismantle, bookings, financial advances, RF and acquisition) is project data. |
| register_steps | of kept records | Approval history of the kept records. |
| register_level_actors | of kept records | Same. |
| register_level_voters | of kept records | Same. |
| register_record_locks | of kept records | Record locks follow their record. |
| team_scope_checks | of kept records | Scope checks of procurement orders go with them. |
| document_slots | slots of kept records | Company and team documents stay; slots of tasks and project records go. |
| document_files | files of kept slots | Same; the files of project data are quarantined. |
| document_record_snapshots | of kept records | Snapshot of a record's documents. |
| record_pages | pages of kept records | A record's page (migration 4245) is kept when its record is kept. |
| comments | comments on kept records | Task comments and comments on project records go. |
| comment_mentions | mentions of kept comments | Follow their comment. |
| comment_reactions | MIXED | Reactions on a comment; they follow the comment’s parts (0346). |
| levels_conversions | conversions of kept records | Two-level conversions of tasks and project records go. |
| import_batches | batches a kept record points at (`historical_direct_batch_id`) | Needed by the foreign key of the kept row; every other batch goes. |
| import_batch_rows | rows of kept batches | Follow their batch. |
| user_drafts | `form.*` drafts, `record.contractors.new` and drafts of kept records | Drafts of tasks and of project records point at deleted rows (the API shows a draft only while its target is readable). |
| stored_object_meta | every key not quarantined | The encryption envelopes of the quarantined files go (the dump keeps them for a restore). |

### Project data (DELETE)

| Table | Reason |
|---|---|
| pmo_milestone_ledger_links | DELETE | Carrier #4542 table: project data, deleted with the sites part. |
| engine_records | DELETE | Carrier #4537 table: project data, deleted with the sites part. |
| asset_disposal_requests | DELETE | Carrier #4538 table: project data, deleted with the sites part. |
| asset_meter_readings | DELETE | Carrier #4538 table: project data, deleted with the sites part. |
| om_pm_plans | DELETE | Carrier #4538 table: project data, deleted with the sites part. |
| asset_events | DELETE | Carrier #4538 table: project data, deleted with the sites part. |
| automation_chain_pack_state | KEEP | Carrier #4539 table: configuration/state, kept by a reset. |
| automation_core_runs | LOG | Carrier #4539 table: append-only operational log, kept by a reset. |
| automation_flow_skips | LOG | Carrier #4539 table: append-only operational log, kept by a reset. |
| automation_link_rules | KEEP | Carrier #4540 table: configuration/state, kept by a reset. |
| automation_flow_task_runs | LOG | Carrier #4540 table: append-only operational log, kept by a reset. |
| worker_instances | DELETE | Carrier #4545 table: project data, deleted with the sites part. |
| sites | Sites: the root of the project data. |
| clusters | Clusters are created by site creation and carry the KPI Acceptance date per cluster. |
| task_instances | Site tasks. |
| task_cover_decisions | Lead decisions on a task (keep, reassign, act on behalf; migration 0140); they follow their task. |
| daily_plans | My Work > Daily Plan: one plan header per region and day (version, lock, reminder; migration 0149). Project data. |
| daily_plan_rows | The manual values, reasons, remarks, added and removed sites and the frozen rows of a locked day (migration 0149); they follow their plan and their site. |
| workflow_steps | Task step ledger. |
| task_level_actors | Task level holders. |
| task_level_voters | Task level votes. |
| task_checklist_items | Checklist items of a task; they go with their task (0887). |
| attendance_entries, attendance_adjustments | Clock-in and clock-out punches with GPS and their audited adjustments (M4, migration 9416); they go with their site. |
| attendance_field_links | The explicit task/site/Permit-to-Work/team link of a clock-in (ISDP-07, migration 9957); deleted with the sites part, before the entries it cascades from. |
| voice_notes | Voice notes on a site, a task or a snag, with their stored audio objects (M-voice, migration 2520); they go with their site. |
| time_entries | Timesheet minutes per person, task and day (migration 1452); they go with their task. |
| timesheet_weeks | Submitted timesheet weeks (migration 1452); deleted with the sites part. |
| task_delay_periods | Delay periods (TRUNCATE, see Guards). |
| admin_overrides | Admin overrides of sites and tasks. |
| site_gate_state | Gate state per site. |
| site_gate_events | Gate events per site. |
| gate_passed_events | Stored gate_passed emit events, one per site, gate and gate date (migration 8108); rederived from the gates after a reset. |
| site_scope_exceptions | Scope exceptions per site. |
| site_snapshots | Weekly site snapshots (KPI). |
| site_workflow_migrations | Site moves between workflow versions. |
| jira_issues | The issue-tracker sync mirror (migration 7230): a copy of external issue data, deleted with the sites part like the site_weather cache (5067). |
| erp_items | The ERP sync item mirror (migration 99983): a copy of external ERP data, deleted with the sites part like the site_weather cache (5067). |
| site_weather | The weather forecast cache per site (migrations 2770, 5067): a copy of public forecast data, deleted with the sites part. |
| saml_idps | SSO identity configuration / sign-in state (migrations 9632-9634, decision 99982): deleted with the sites part. |
| sso_auth_states | SSO identity configuration / sign-in state (migrations 9632-9634, decision 99982): deleted with the sites part. |
| sso_identities | SSO identity configuration / sign-in state (migrations 9632-9634, decision 99982): deleted with the sites part. |
| sso_ldap_group_links | SSO identity configuration / sign-in state (migrations 9632-9634, decision 99982): deleted with the sites part. |
| sso_oidc_group_links | SSO identity configuration / sign-in state (migrations 9632-9634, decision 99982): deleted with the sites part. |
| sso_saml_group_links | SSO identity configuration / sign-in state (migrations 9632-9634, decision 99982): deleted with the sites part. |
| sso_scim_group_links | SSO identity configuration / sign-in state (migrations 9632-9634, decision 99982): deleted with the sites part. |
| sso_signin_proofs | SSO identity configuration / sign-in state (migrations 9632-9634, decision 99982): deleted with the sites part. |
| sso_used_assertions | SSO identity configuration / sign-in state (migrations 9632-9634, decision 99982): deleted with the sites part. |
| gis_networks | GIS networks of a project (migration 12308): project data, deleted with the sites part. |
| gis_site_assignments | Sites assigned to a GIS network (migration 12308); they go with their network and their site (ON DELETE CASCADE). |
| gis_field_collections | Field collection points captured on a site (migration 12308); they go with their site. |
| gis_ai_drafts | GIS AI draft reviews (migration 12308): project data, deleted with the sites part. |
| site_drafts | Proposed sites. |
| baseline_versions | Baseline plan versions (the project plan; no seed). |
| pmo_risk_appetite | Deleted with the sites part | The risk appetite levels and limits (9924). |
| pmo_risk_reserves | Deleted with the sites part | The contingency and management reserves (9924). |
| plc_risk_links | Deleted with the sites part | PLC risk links (9924). |
| plc_risk_exceptions | Deleted with the sites part | PLC risk exceptions (9924). |
| plc_risk_events | Deleted with the sites part | PLC risk events (9924). |
| pmo_control_tower_exceptions | Deleted with the sites part | Control-tower exceptions (11721). |
| pmo_risk_reserve_draws | Deleted with the sites part | The reserve draws (9924). |
| pmo_evm_control_accounts | Deleted with the sites part | The EVM control accounts (9923). |
| pmo_evm_periods | Deleted with the sites part | The EVM periods per control account (9923). |
| pmo_baseline_costs | Planned costs per baseline version, site and currency; deleted with the sites part. |
| pmo_baseline_cost_matches | Matched actual costs per baseline version, site and currency; deleted with the sites part. |
| pmo_scenarios | The shared scenario identities; deleted with the sites part. |
| pmo_scenario_refs | The linked sources of the scenarios; deleted with the sites part. |
| pmo_structure_nodes | Deleted with the sites part | The OBS/CBS/RBS/WPS structure trees per site (9921). |
| pmo_wbs_raci | Deleted with the sites part | The RACI assignments of the WBS nodes (9921). |
| pmo_control_accounts | Deleted with the sites part | The WBS control accounts per site (9921). |
| launch_waves | Launch waves (migration 10946); project data, deleted with the sites part. |
| launch_wave_sites | Sites of a launch wave (migration 10946); deleted with the sites part, before its wave. |
| material_readiness | Material readiness by site and wave (migration 10946); deleted with the sites part. |
| plan_scenarios | Plan scenarios, compare and promote (migration 10946); deleted with the sites part. |
| search_index_entries | Search index entries; deleted with the sites part. |
| score_history | Score evaluations; deleted with the sites part. |
| attachments | Attachment records; deleted with the sites part. |
| attachment_downloads | Attachment download register; deleted with the sites part. |
| label_drafts | Arabic label draft queue (migration 10970); deleted with the sites part. |
| vendor_support_contracts | Deleted with the sites part | The vendor support contracts (9966). |
| diagnostics_packages | Deleted with the sites part | The diagnostics package manifests (9966). |
| offline_packages | Deleted with the sites part | The signed offline install/upgrade packages (9966). |
| protection_events | KEEP | The protection rejection/tamper log (9968). |
| installation | KEEP | The installation record (one row): the installed version and the default SLA plan. |
| installer_runs | Deleted with the sites part | The journal of upgrades and rollbacks. |
| installation_licenses | KEEP | The license fingerprint and state (the key itself is never stored). |
| installation_setup_steps | KEEP | The setup wizard steps. |
| installation_backups | Deleted with the sites part | The journal of backup runs. |
| installation_restores | Deleted with the sites part | The journal of restore drills and restore requests. |
| installation_audit_exports | KEEP | The sealed audit exports. |
| installation_audit_seals | KEEP | The periodic audit seals. |
| support_sla_policies | KEEP | The two SLA plans. |
| support_cases | Deleted with the sites part | The support cases. |
| support_case_events | Deleted with the sites part | The events of the support cases. |
| support_tickets | Deleted with the sites part | The support tickets (9704). |
| support_ticket_attachments | Deleted with the sites part | The scanned ticket attachments (9704). |
| support_ticket_deliveries | Deleted with the sites part | The ticket delivery attempts and DLQ rows (9704). |
| support_events | Deleted with the sites part | The support ticket and access events Outbox (9704). |
| support_break_glass | KEEP | The break-glass grants: security evidence (9704). |
| support_secrets | KEEP | The sealed support webhook secret: configuration (9704). |
| updater_runs | Deleted with the sites part | The on-prem updater run journal (97031). |
| updater_events | Deleted with the sites part | The updater events Outbox (97031). |
| pmo_demands | Deleted with the sites part | The demands, one open per site/requester/title. |
| pmo_demand_scores | Deleted with the sites part | The criterion scores of the demands. |
| pmo_funding_scenarios | Deleted with the sites part | The funding scenarios of the demands. |
| pmo_demand_projects | Deleted with the sites part | The one project created per accepted demand. |
| pmo_demand_project_queue | Deleted with the sites part | The demands waiting for the project object. |
| pmo_gate_decision_deliveries | Deleted with the sites part | The delivery rows of the gate decisions. |
| pmo_gate_execution_queue | Deleted with the sites part | The kill/hold decisions waiting for manual execution. |
| pmo_allocations | Deleted with the sites part | The allocations. |
| pmo_contracts | Deleted with the sites part | The contracts. |
| pmo_risk_exposure_snapshots | LOG | The risk-exposure snapshots. |
| pmo_ticks | KEEP | The six scheduled ticks (all off). |
| pmo_tick_runs | LOG | The tick runs. |
| pmo_settlements | Deleted with the sites part | The settlements linked to allocations. |
| pmo_reconciliation_runs | LOG | The scheduled reconciliation runs. |
| pmo_gate_due_dates | Deleted with the sites part | The gate due dates. |
| pmo_delegation_limits | Deleted with the sites part | The financial delegation limits (9922). |
| pmo_tolerances | Deleted with the sites part | The management-by-exception tolerances (9922). |
| pmo_investment_appraisals | Deleted with the sites part | The NPV/IRR investment appraisals (9922). |
| pmo_status_reports | Deleted with the sites part | The status reports with the red narrative (9922). |
| pmo_programmes | KEEP | The programmes (configuration). |
| pmo_programme_projects | Deleted with the sites part | Which projects sit in which programme. |
| pmo_project_dependencies | Deleted with the sites part | The cross-project dependencies. |
| pmo_dependency_impacts | Deleted with the sites part | The propagated impacts of dependencies. |
| pmo_change_control_boards | KEEP | The change control boards (configuration). |
| pmo_ccb_members | KEEP | The named members of the change control boards. |
| pmo_change_requests | Deleted with the sites part | The change requests. |
| pmo_change_decisions | Deleted with the sites part | The decisions on change requests. |
| pmo_portfolio_change_log | Deleted with the sites part | The portfolio change log. |
| pmo_monte_carlo_runs | Deleted with the sites part | The portfolio-level Monte Carlo runs. |
| pmo_monte_carlo_inputs | Deleted with the sites part | The inputs of the Monte Carlo runs. |
| pmo_monte_carlo_results | Deleted with the sites part | The stored P50/P80/P95 results of the Monte Carlo runs. |
| pmo_portfolio_scenarios | Deleted with the sites part | The portfolio scenarios. |
| pmo_scenario_projects | Deleted with the sites part | The funded projects of the portfolio scenarios. |
| pmo_optimization_runs | Deleted with the sites part | The optimization runs and their chosen funding. |
| pmo_capacity_heatmaps | Deleted with the sites part | The four-week capacity heatmaps. |
| pmo_resource_forecasts | Deleted with the sites part | The future resource forecasts. |
| pmo_ai_forecasts | Deleted with the sites part | The AI delay and cost forecasts. |
| pmo_ai_next_actions | Deleted with the sites part | The AI next-best actions. |
| pmo_ai_assist_calls | Deleted with the sites part | The links from the PMO assistant to ask calls. |
| pmo_stakeholders | Deleted with the sites part | The stakeholder register. |
| pmo_communication_plans | Deleted with the sites part | The communication plans. |
| pmo_communication_items | Deleted with the sites part | The communication items. |
| pmo_audit_packages | KEEP | The scheduled audit/compliance report packages (evidence). |
| pmo_audit_package_items | KEEP | The evidence items of the audit packages. |
| pmo_gate_evidence | Deleted with the sites part | The evidence linked to gates. |
| pmo_roadmap_items | Deleted with the sites part | The portfolio roadmap items. |
| pmo_roadmap_scenarios | Deleted with the sites part | The roadmap scenarios (draft date moves). |
| pmo_roadmap_moves | Deleted with the sites part | The date moves inside roadmap scenarios. |
| pmo_lessons | Deleted with the sites part | The lessons learned. |
| pmo_lesson_suggestions | Deleted with the sites part | The auto-suggested lessons. |
| pmo_portal_grants | Deleted with the sites part | The executive/funder portal grants. |
| baseline_entries | Baseline dates per site. |
| pmo_wiring_checks | The PMO wiring verification journal (migration 9614): deleted with the sites part. |
| pmo_connectors | The PMO connector registry (migration 9614): deleted with the sites part; reseeds itself on the next read or write. |
| report_alert_pending | The report alert pending clock (migration 0900): when a condition first held, per rule and target; deleted with the sites part. |
| plan_freezes | Frozen plans (a named copy of the baseline dates). |
| plan_freeze_rows | The frozen baseline dates per site and milestone. |
| pmo_wbs_dependencies | WBS dependencies between work packages. |
| pmo_wbs_nodes | WBS work packages per site. |
| rollout_plans | Rollout plan versions per project (9799); deleted with the sites part. |
| rollout_plan_lines | Staged network-planning lines with generated task/WBS links (9799); deleted with the sites part, before the plans. |
| rollout_plan_events | Rollout transactional outbox (9799); deleted with the sites part, before the plans. |
| rollout_setting_overrides | Scoped rollout settings layers (9799); configuration, kept. |
| pmo_schedule_runs | WBS schedule simulation runs (journal only). |
| what_if_scenario_events | What-If scenario lifecycle events (migration 9700); deleted with the sites part, before the scenarios. |
| what_if_adjustments | What-If scenario stage moves (migration 9700); deleted with the sites part, before the scenarios. |
| what_if_scenarios | Saved What-If scenarios of the site Gantt (migration 9700); deleted with the sites part. |
| pmo_allocations | Dated allocations (migration 9669); they follow their site. |
| pmo_allocation_simulations | Saved allocation simulations (migration 9669); they follow their region. |
| pmo_allocation_simulation_items | The proposals of a saved allocation simulation (migration 9669); they follow their simulation. |
| pmo_qualification_exemptions | Approved qualification waivers (migration 9669); they follow their person. |
| change_requests | Change Control. |
| rf_design_records | RF & Design register. |
| acquisition_candidates | Acquisition register. |
| procurement_records | Procurement register (assignments included). |
| gecol_records | GECOL register. |
| hlc_records | fiber register. |
| hlc_pr_links | HLC PR links. |
| hlc_legacy_migrations | HLC legacy moves. |
| permit_records | Permits & HSE register. |
| quality_inspections | Quality register. |
| issues | Issue Log. |
| risks | Risk Register. |
| readiness_handover | Readiness & Handover register. |
| as_built_records | As-Built values (the item list stays). |
| meetings | Meetings. |
| meeting_actions | Meeting actions. |
| warehouse_serials | Serial stock (the item master stays). |
| warehouse_site_qty | Stock per site. |
| wh_movements | Warehouse movements (DN, RN, PL, adjustments). |
| wh_movement_lines | Movement lines. |
| wh_movement_lots | Movement lots (lot number, expiry and quantity per line; FEFO option, off by default). |
| qr_labels | QR labels (migration 999685): one active label per entity with its opaque token; project data, deleted by a data reset. |
| qr_scan_log | QR scan attempts (migration 999685); deleted with qr_labels by a data reset. |
| vehicle_reservations | Car Dispatcher bookings (the vehicles stay). |
| assignment_readiness | Ready to mobilize per assignment. |
| snags | QC snags. |
| snag_photos | QC photos (TRUNCATE, see Guards; files quarantined). |
| snag_level_voters | Snag votes. |
| document_site_overrides | Document "not required" per site. |
| document_task_snapshots | Snapshot of a task's documents. |
| document_export_jobs | Export jobs, Master and log exports (files quarantined). |
| client_import_runs | Client Setup migration/import runs (migration 10870); they go with the imports part. |
| client_import_rows | Staged rows of the Client Setup import runs; they follow their run. |
| library_generated_docs | Documents generated for sites in Library > Forms (W5, migration 0151; the file is kept in the row, nothing to quarantine). Their numbers stay issued in doc_number_issues (KEEP), so a number is never reused after a reset. |
| wiki_pages | Wiki pages of the Library (FT-08, migrations 4250/8066): project knowledge, hidden pages included; they go with the documents part. |
| wiki_page_versions | The saved history of the wiki pages (8066); they follow their page. |
| wiki_page_sites | The site links of the wiki pages (8066); they follow their page. |
| media_annotations | Review pins on stored images and PDFs (FT-13, migration 4266); they go with the documents part. |
| annotation_rounds | Approval rounds of a review pin (FT-13, migration 4266); they follow their pin. |
| import_batch_jobs | Background runs of batches. |
| import_uploads | Background uploads. |
| master_reconciliation_runs | Legacy Master uploads (stored file quarantined). |
| master_reconciliation_rows | Their rows. |
| master_reconciliation_diffs | Their differences. |
| mi_apply_jobs | Master import apply jobs. |
| hrf_stage_marks | Staging marks of a Master load (transient). |
| hgd_marks | Transaction markers (transient). |
| notifications | Inbox. |
| watches | Follows. |
| progress_snapshots | Project Status snapshots. |
| company_score_history | Frozen monthly company scores (part kpi). |
| dash_snapshot_runs | KPI snapshot runs (TRUNCATE, see Guards). |
| pmo_report_runs | Runs of the scheduled PMO reports (migration 9649): report outputs, deleted with the sites part. |
| pmo_pack_versions | Recorded versions and archive snapshots of the scheduled PMO packs (migration 10300, classified in 9983): project data, deleted with the sites part. |
| ps_manual_values | Manual Project Status values (TRUNCATE, see Guards). |
| ps_manual_plans | Manual Project Status plans (TRUNCATE, see Guards). |
| approval_quorum_votes | Append-only quorum votes (migration 9120), deleted with the sites part; the guard lets only the running reset delete them (`pmis_reset_owner` with the reset marker, like `doc_files_guard`). The policies stay. |
| benchmark_metrics | Portfolio insight internal benchmarks (migration 10947); project data, deleted with the sites part. |
| lesson_project_links | Portfolio insight lessons linked to projects (migration 10947); project data, deleted with the sites part. |
| site_coverage_profiles | Portfolio insight site coverage profiles (migration 10947); project data, deleted with the sites part. |
| stakeholder_engagements | Portfolio insight stakeholder engagements (migration 10947); project data, deleted with the sites part. |
| telecom_capabilities | Portfolio insight telecom capability assessments (migration 10947); project data, deleted with the sites part. |
| vendor_sla_deductions | Vendor SLA penalty/deduction rows (migration 9120), deleted with the kpi part; the rules and the parties stay. |
| vendor_scorecards | Periodic vendor scorecards (migration 9120), deleted with the kpi part, like the frozen company scores. |
| document_version_reviews | Document version comparisons/redlines (migration 9120), deleted with the documents part, before the files they point at. |
| document_review_stamps | Multi-reviewer document stamps (migration 9120), deleted with the documents part, before the reviews and files they point at. |
| incident_capa_actions | CAPA actions of an incident investigation (migration 9120), deleted with the incidents part, before their investigation. |
| incident_investigations | Structured incident investigations (migration 9120), deleted with the incidents part. |
| pmo_contracts | Contracts (lifecycle); deleted with the contracts part, before the sites they name (migration 9636). |
| pmo_contract_amendments | Amendments of a contract; they follow their contract (ON DELETE CASCADE). |
| pmo_contract_events | Lifecycle events of a contract; they follow their contract (ON DELETE CASCADE). |
| construction_delay_recovery | Delay recovery plans (migration 9927), deleted with the sites part. |
| construction_claims | Construction claims (migration 9927), deleted with the sites part. |
| construction_eot_notices | Extension-of-time notices (migration 9927), deleted with the sites part. |
| construction_hse_events | HSE safety events (migration 9927), deleted with the sites part. |
| construction_final_accounts | Final accounts and handover checklists (migration 9927), deleted with the sites part. |
| site_esg_assessments | Site ESG assessments (migration 10948), deleted with the sites part. |
| asset_lifecycle | Asset lifecycle warranty/maintenance records (migration 10948), deleted with the sites part. |
| pmo_funding_sources | Funding sources of PMO finance (migration 9613): the external funding of a site or project, deleted with the sites part. |
| pmo_funding_disbursements | Money received against a funding source (migration 9613), deleted with the sites part, before its source. |
| pmo_budget_cost_class | The CapEx/OpEx class of a budget line (migration 9613), deleted with the sites part. |
| pmo_ledger_entries | Ledger entries of PMO finance (migration 9613), deleted with the sites part. |
| pmo_ledger_matches | The match of a ledger entry to an invoice (migration 9613), deleted with the sites part; it follows its entry (ON DELETE CASCADE). |
| pmo_requests | Unified requests to the PMO (migration 12526), deleted with the sites part. |
| pmo_request_events | The state history of a unified PMO request (migration 12526), deleted with the sites part. |
| daily_plan_row_needs | What a Daily Plan row needs from the PMO cycle (migration 12527), deleted with the sites part. |
| pmo_assignment_drafts | Assignment letter drafts of the PMO cycle (migration 12527), deleted with the sites part. |
| pmo_request_escalations | The escalation link of a PMO assignment request to its one Issue (migration 12527), deleted with the sites part. |

Outside the `public` schema nothing is touched (`sham_admin.migrations`, the installer's record of applied migrations, stays).

## After a reset: recreating the sites from the Master (0155)
After a reset of the sites part, the owner's Master cannot be applied as it was ("No typed task column of this file belongs to a site of Workspace"): every Site ID is "Not in Workspace". Upload the Master again and apply it with **"Create the sites that are not in Workspace from the Master"** (a System Admin, or the holder of both levels of `site_creation`): the sites are created first by the New sites path, then their task dates and register rows are entered in the same apply (in the background for a big file). The New sites batch of the run is classified like any batch its site drafts point at (the sites part); `import_batches.master_run_id` and the new columns of `mi_apply_jobs` have no foreign key, so a partial reset that keeps one side never fails on the other. No table was added.

## Open

- **MinIO storage.** The script and Settings quarantine files on local disk only; with `S3_ENDPOINT` set the script stops before any change and
  Settings refuses the run (409 `storage_not_supported`). A MinIO variant (a copy to a `pre-reset-<timestamp>/` prefix, then a delete of the
  originals once the copy is verified) is not written: a copy-then-delete is not the rename the rules ask for.
- **Settings quarantine place.** `<STORAGE_DIR>/.pre-reset-<timestamp>` (inside the store) instead of the script's `<STORAGE_DIR>-pre-reset-<timestamp>`
  (beside it), because the API cannot write the data root. If the owner wants the same place for both, the installer must give the service a
  writable quarantine root on the same filesystem.
- **Settings while a reset runs.** A compromised `pmis_app` can take the advisory lock `353383097684` itself and keep every route at 503 (a denial of
  service, never a deletion); it can already do worse. Nothing in the API takes that lock outside `data_reset_core`.
- **Run without a backup (0154).** The option has no admin switch (`allow_no_backup` was not added). If the owner wants to forbid it later, a guarded
  setting read by `admin_data_reset_request` is the place. A run without a backup cannot be undone from a backup; the quarantined files stay.
- **Backup rows.** A server needs the updated `db-backup.sh` (migration 0146 era) and one successful backup after it before a Settings run is
  possible. The operator script keeps its own pre-reset `pg_dump`.
- **External party contracts** (`external_party_contracts`, contract records of the Contractors register) are kept as master data of the
  companies. If the owner sees contracts as project data, they move to DELETE.
- **status_transitions, status_updates, mail_outbox** stay (append-only by design). `status_transitions` then holds history of deleted tasks
  and records (no foreign key; joins drop them). `mail_outbox` may hold queued mails about deleted tasks that are still sent after the reset.
  `status_updates` holds weekly status texts of the old project.
- **contractor_alerts_sent** stays: its order-mismatch rows name deleted orders (harmless, new orders get new ids).
- **Quarantine retention.** Project documents are kept for the life of the project plus 10 years (non-functional requirements). The quarantine
  directory and the two backups should be kept (in the encrypted backup store) until the owner decides; the script never deletes them.
- **Backup encryption.** `pre-reset-*.dump` and the tar are written root-only (0600) but not encrypted; copy them to the encrypted backup store.
- **Absences and the staff registry** stay in "everything"; since 0152 the optional `staff` part empties both (owner decision 2026-11-24).
- **Contractors.** The Contractors register (companies, teams, contracts) is master data and has no part: no scope deletes it. If the owner wants it
  selectable, its part must also decide the companies (`external_parties`) its approval wrote.
- **mail_outbox** stays a log in every scope, also with the `notifications` part (queued mails of deleted notifications may still be sent).
- **Invitations** (`user_invitations`) stay with the `roles` part: an open invitation may name a group or role assignment that the part removed; it
  should be revoked and sent again after such a reset (not automated).

## Archive before delete (migration 0371, contract 0.15.266)

A request can ask for an archive of what the reset deletes. The choice is made with the request and never changes: `none` (as before), `download` (the run needs the archive made and downloaded once; kept 7 days at most) or `keep_90` (the run needs the archive made; kept 90 days, any number of downloads). It is shown to the approver. It is not part of `scope_hash`: the hash variants (backup choice, narrowing) stay as they are.

- **Make:** the System Admin who requested or approved the request makes the archive while the request is approved (`POST /settings/data-reset/requests/{id}/archive`, step-up). The build is a zip with `records.xlsx` (one sheet per register on the current template, only the records the reset deletes, every state), the stored files (`files/`) and `manifest.csv`. A failed build leaves everything as it was; make it again.
- **Gate:** `POST .../run` is refused with 409 `archive_required` until the archive is ready (mode `download`: and downloaded once).
- **Download:** a System Admin with a step-up (`GET .../archive/download`). Every download is an audit row and a security-log entry (`project_data_reset`, step `archive_download`).
- **Restore:** upload the Excel file again through the template of each register. The rows enter the normal approval path (L1, then L2) as new data. The archive does not restore users, settings or anything outside the registers.
- **Expiry:** an archive past its keep date is removed (the stored file, then the row is marked `purged`) the next time the reset page is read.
- **Storage:** the archive is a stored object (encrypted) in the document store, not in the quarantine directory. The archive row survives the reset (`data_reset_archives` is KEEP in `data_reset_plan()`).

## Waiting period after the approval (contract 0.15.268, migration 0372)

The approval does not open the run at once. Settings > Data > Data reset has a setting "Waiting period after approval", next to the request expiry and the backup age: immediately (0), 30 minutes, 24 hours (the default) or a custom number of hours or days (up to 30 days). A request takes the value as it is when the request is made, the approver sees it in the approval dialog, and it cannot change afterwards (the guard `data_reset_rows_guard`).

- The approval sets `run_after` (approval plus the wait). The request then stays open for the usual request expiry counted from `run_after`, so a long wait does not expire it.
- Until `run_after` the run is refused with 409 `cooloff_active`; the Run button is disabled and the request card shows a live countdown.
- Either System Admin can cancel while the request waits (the cancel door is open to any System Admin in `requested` and `approved`).
- Both admins (the requester and the approver) get an in-app notice at the approval and another shortly before the wait ends (an hour before, or half way for a short wait). `data_reset_cooloff_notify()` sends it; the API calls it with the state of the page and from a one-minute timer when jobs are on. It is safe to call by hand.
- The setting can be changed only while no request is open, as the other two.

## Custom registers (migration 0592)

The records of the custom registers (keys `custom_...`) are one part, `custom_registers`. Their definitions and columns are settings and stay.
- pmo_control_tower_exceptions (11721) are records: DELETE with project data; pmo.predictive_control setting KEEP.
- pmo_business_cases, pmo_readiness_assessments, pmo_workforce_plan and pmo_reprioritization_proposals (11720) are records: DELETE with project data; pmo.governance setting KEEP.

- `plc22_initiation_packages`, `plc22_initiation_assignments`,
  `plc22_steering_committees`, `plc22_steering_members`,
  `plc22_steering_meetings`, `plc22_steering_attendance`, `plc22_steering_votes`,
  `plc22_initiation_decisions` and `plc22_initiation_ai_drafts` (12083) are
  project records: DELETE with project data, children before parents;
  initiation settings in `plc22.creation` are KEEP.
- pmo_board_packs (11722) are records: DELETE with project data; reports.board_pack setting KEEP.
| settings_transfer_log | LOG | Carrier #4541 table: append-only operational log, kept by a reset. |
