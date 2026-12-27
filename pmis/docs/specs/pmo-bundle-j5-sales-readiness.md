# PMO bundle J-5 — Sales readiness, on-prem (migrations 9960–9968, contracts 0.15.9960–0.15.9968)

The last commercial item of the PMO proposal (§2.5, items 5.1–5.6): make the system sellable as an
on-prem installation on the customer's own servers. The sale is on-prem — not cloud, not hosted — with
no multi-tenancy (each company has its own installation) and a simple commercial side (no
over-branching). This bundle builds the installer record, the license, the setup wizard, the
backup/restore journal, the sealed audit export and the support SLA. It builds no PMO module itself.

## 0. Decisions this bundle rests on (Ahmed, 2026-12-11)

- **On-prem sale, no multi-tenancy, simple commercial side** (20:23 EET). Consequence: C-01 is not
  required, C-03/C-04 (billing/tiers) are deleted, C-16 is settled. There is no subscription, no
  billing and no usage metering anywhere in this bundle — the license is a one-off proof of purchase.
- **No fixed limit on projects** (21:07 EET): the system works with any number of projects (1, 2, 3,
  4, 5 or more). The license caps nothing; the setup wizard has no project-count step and records
  `project_limit: null`; the installation record holds no project count.
- **No Google key from Ahmed, ever** (21:06 EET): the key is entered by the customer/admin at
  installation via Settings; the isolated-env trial uses a test double. Nothing in this bundle asks
  for a key.
- **JOBS/SMTP/VAPID activation stays locked**: the expiry notices, the seal tick
  (`sales.audit.seal_interval_hours`) and the retention purge are wired into the one central
  hourly job step (`sales_readiness_tick`, migration 9968; no parallel engine) behind the
  `sales_readiness` scheduler-registry switch, seeded OFF. Runtime activation is an admin
  switching it on later, by the separate decision. Nothing here activates them by default.

## 1. The six items

### 5.1 Installer (migration 9960, C-14)

| | |
|---|---|
| Spec | `installation` (the singleton row: installed version, when recorded) and `installer_runs` (the journal of upgrade/rollback runs: kind, from/to version, status, pre-update backup reference, reason, who recorded it). `installer_status()` reads the version, the run count and the last run; `installer_record_run()` is the guarded writer (admin.settings edit for all regions, reason, audited `installer_run_record`). A successful upgrade moves the installed version forward; a successful rollback moves it back; a failed run moves nothing. |
| Links | Installer → numbered migrations → customer settings → rollback path. The installer itself is not rebuilt: `install-ubuntu.sh` installs, `tools/install/update.sh` upgrades in place only from a vendor-signed package (verified fail-closed against the shipped trusted key, fast-forward to the signed commit only, then the installer applies the new numbered migrations, rebuilds and restarts; no plain-pull path and no environment opt-out), `tools/install/rollback.sh` rolls back (code only, or code and database from the pre-update dump of `pre-update-backup.sh`, KEEP 3), and `migration-checksums.sh` records and verifies the SHA-256 of every applied migration. |
| Upgraded feature | Numbered migrations + a change log with no upgrade/rollback procedure for the customer — upgraded to a recorded, visible upgrade path. |
| Acceptance | Install + upgrade + rollback documented (`docs/ops/install-upgrade-rollback.md`, customer guide 10) and visible on the page. The API never runs an upgrade or a rollback itself. |

### 5.2 License + activation (migration 9961, C-03 simplified)

| | |
|---|---|
| Spec | `installation_licenses`: one row per activation. Only the SHA-256 fingerprint of the key is stored (64 hex); the key itself is never stored, never logged and never returned. `issued_to`, `expires_at` (null = perpetual), status active/revoked/superseded; expiry is computed (an active row past `expires_at` reports expired). `license_status()` returns the state with the first 8 fingerprint characters for display. `license_activate()` supersedes any active license; `license_revoke()` revokes it (the API additionally requires a fresh step-up). Key format: `SHAM-XXXX-XXXX-XXXX-XXXX` (A-Z, 0-9). |
| Links | License → installation → activation at setup → expiry reminder (`sales.license.expiry_reminder_days`, 0–365, default 30). |
| Upgraded feature | No way to prove what was paid — upgraded to one license per installation, activated at setup. |
| Acceptance | A key activates at setup; the page shows the state; the key itself appears nowhere. **The key is proof of purchase, not a kill-switch**: an installation without an activated license keeps working and the page shows "Not activated". There are no subscription, billing or usage columns, and the license caps no projects, sites or users. |

### 5.3 Setup wizard at installation (migration 9962, C-02 + C-15)

| | |
|---|---|
| Spec | `installation_setup_steps`: one row per step (domain, branding, identity, mfa, license, backup) with status pending/done/skipped, the recorded choice and a detail. `installation.setup_completed_at` is stamped by `setup_complete()`, which refuses until domain, branding, identity and mfa are done and names the missing ones. License and backup are recommended, not blocking. `setup_status()` returns the steps, the completion time, whether the required steps are done, and `project_limit: null`. Setting `sales.setup.show_wizard` (bool, default true) shows the banner until completion. |
| Links | Setup → domain/branding settings → identity (M365 SSO/SCIM on main, migration 8109) → MFA → license (9961) → backup (9963). |
| Upgraded feature | M365 SSO/SCIM on main (8109) with no guided setup — upgraded to a setup wizard at installation. No identity backend is rebuilt here: OIDC/SAML sign-in, SCIM provisioning and session revocation on deprovisioning are 8109's, reused as-is. |
| Acceptance | The wizard completes end to end; the required steps gate completion; the wizard never asks for a project count. |

### 5.4 Backup / restore (migration 9963, C-12)

| | |
|---|---|
| Spec | `installation_backups` (the journal of backup runs: kind full/incremental, location, size, SHA-256 checksum, status) and `installation_restores` (drills and restore requests). `backups_status()` reads the last successful base backup from the System Log with the same `backup_ok` predicate the backup page and the backup-missing check read. `backup_record_run()` records a run; `backup_record_drill()` records that a backup was read back; `backup_request_restore()` records a restore request (the API additionally requires a fresh step-up) and, when `sales.backup.require_before_restore` is on (default true), refuses unless a successful base backup exists within the last 24 hours. The restore itself runs from `infra/backup/db-restore.sh`. Settings: `sales.backup.retention_days` (30–3650, default 365), `sales.backup.require_before_restore` (bool, default true). |
| Links | Backup → this installation's data → restore → retention. The nightly pgBackRest base backup with continuous WAL archiving (RPO 15 minutes, RTO 4 hours) and its optional encrypted Drive copy (8860, off by default) stay the server backup; the read-only status page `GET /settings/backup` stays the status surface. The repo Drive backup is a different thing: it never restores customer data, and this journal is the customer-data record. |
| Upgraded feature | A repo Drive copy only — upgraded to backup, restore, recovery and retention per installation, with drills that prove a backup can be read back. |
| Acceptance | A restore is documented and provable by drill; a restore request without a fresh backup is refused while the rule is on. |

### 5.5 Audit log (migration 9964, C-10 simplified)

| | |
|---|---|
| Spec | `installation_audit_exports` (the journal of sealed exports: time range, audit_log id range, row count, SHA-256, format) and `installation_audit_seals` (periodic seals over the same ranges). `audit_log_id_range_hash()` is the one canonical hash (id, UTC time, actor, action, entity type, entity id, reason, before, after; one line per row, ordered by id; SHA-256), shared by the export and the verify so a checksum can only match when both sides hashed the same rows the same way. `audit_log_export()` covers at most 31 days and 5000 rows and returns the rows as JSON (the page offers JSON/CSV download); `audit_log_export_verify()` recomputes the hash over the stored id range and reports whether it matches; `audit_log_seal()` seals every row since the previous seal. The id range is what makes verification stable: the export's own audit row is written after the hash and has a higher id, so it can never fall inside the exported range. Settings: `sales.audit.export_retention_days` (30–3650, default 365), `sales.audit.seal_interval_hours` (1–168, default 24). |
| Links | Audit → this installation → sealed export → verify. The audit log itself is untouched: append-only (0002), its hash chain `audit_log_chain` is kept (see `docs/ops/data-reset.md`), reads go through `log_audit_read` with `log_audit_chain_seq`, and the day-to-day CSV export stays the Logs export (`document_export_jobs`, capped by `export.max_rows`). The sealed export is the handover export for an external auditor, not a second day-to-day export. |
| Upgraded feature | A 10-year audit log with no per-installation export and no seal — upgraded to a sealed, verifiable export per installation. |
| Acceptance | An export carries a checksum an auditor can recompute; a verify run reports match/mismatch; a seal covers every row since the previous seal. |

### 5.6 Support (migration 9965, C-09 + C-06)

| | |
|---|---|
| Spec | `support_sla_policies` (standard and premium: response and resolution hours per severity, business hours as text, channels), `support_cases` (title, severity, status, SLA due times computed from the default plan, resolved/breached flags) and `support_case_events` (the case journal). `support_sla_json()` reads the policies with the default plan (`installation.default_sla_plan` — a text value, so it lives on the installation row and not in the settings catalogue, whose writer only accepts int, int_list and bool kinds). `support_sla_save()` validates every target (1–720 hours) and channels (in_app, email, phone). `support_case_open()` computes the due times from the default plan. `support_case_set_status()` allows only open → in_progress/waiting/closed, in_progress → waiting/resolved/closed, waiting → in_progress/resolved/closed, resolved → closed/in_progress; closed is terminal; resolving stamps `resolved_at` and whether the resolution breached. Seeded standard (critical 4/24, high 8/72, medium 24/120, low 72/240 hours; Sun–Thu 08:00–17:00; in-app, email) and premium (critical 1/8, high 2/24, medium 8/72, low 24/120 hours; Sun–Sat 08:00–20:00; in-app, email, phone). Business hours are a stated commitment; due times are calendar hours. |
| Links | Support → SLA → documentation → training. The customer-facing guides are `docs/customer/10-installation-and-setup.md`, `11-backup-restore-and-audit.md` and `12-support-sla-and-training.md`, upgraded from the strong internal docs (the internal docs are the source, not replaced). |
| Upgraded feature | Strong internal docs with no customer-facing guides and no support model — upgraded to a support model with SLA and customer guides plus training. |
| Acceptance | The support model and SLA are visible and editable; a case carries due times from its plan and a breach flag on resolve. |

## 2. Deliberately deferred (not missing)

C-05 white-label, C-07 trial/demo, C-08 migration/import, C-17 customer API/marketplace are out of
the first commercial track by decision. They are not built here and not claimed missing. C-18 (the
commercial checklist) stays a low-priority list, not a build item.

## 3. C-11 / C-13 — verification items, not claims

C-11 and C-13 are documented verification items, not claims. No data-protection evidence
(GDPR/DPA/residency/PII) was found in verification, and load evidence exists on main
(`docs/ops/load-test.md`) but none PMO-specific. This bundle makes no compliance claim: what the
installer actually enforces is encryption at rest, RLS with definer-only writes, the append-only
audit log with its hash chain, and step-up authentication where the API requires it (license revoke,
restore request). The settings and the procedures are complete; the compliance evidence is still owed
by verification, not invented here.

## 4. Endpoints

All under `/sales-readiness`, System Admin (`admin.settings` view for reads; the writers enforce
admin.settings edit for all regions inside the database, with a reason and one audit row each).

| Endpoint | What it does |
|---|---|
| `GET /sales-readiness/status` | Installation + license + setup + backups + audit counts + support counts + the `sales` settings group |
| `GET /sales-readiness/installation/runs`, `POST /sales-readiness/installation/runs` | The upgrade/rollback journal; record a run |
| `GET /sales-readiness/license`, `POST /sales-readiness/license/activate`, `POST /sales-readiness/license/revoke` | License state; activate (key hashed, fingerprint only); revoke (step-up) |
| `GET /sales-readiness/setup`, `POST /sales-readiness/setup/step`, `POST /sales-readiness/setup/complete` | Wizard state; record a step; complete (required steps enforced) |
| `GET /sales-readiness/backups`, `POST /sales-readiness/backups/record`, `POST /sales-readiness/backups/:id/drill`, `POST /sales-readiness/backups/:id/restore-request` | Backup journal; record a run/drill; request a restore (step-up, fresh-backup rule) |
| `GET /sales-readiness/audit/exports`, `POST /sales-readiness/audit/export`, `POST /sales-readiness/audit/exports/:id/verify`, `POST /sales-readiness/audit/seal` | Sealed exports and seals; export (31 days / 5000 rows); verify; seal |
| `GET /sales-readiness/support/sla`, `PUT /sales-readiness/support/sla/:plan` | SLA policies; save a plan |
| `GET /sales-readiness/support/cases`, `POST /sales-readiness/support/cases`, `PATCH /sales-readiness/support/cases/:id` | Support cases; open; move (allowed transitions only) |

Settings > Data > Sales readiness is the page. The seven new settings keys live in group `sales`
in `system_values_catalogue()` (same idempotent patch as 8860) and are edited in Settings > Data >
System values: `sales.license.expiry_reminder_days` (0–365, 30), `sales.setup.show_wizard` (bool,
true), `sales.backup.retention_days` (30–3650, 365), `sales.backup.require_before_restore` (bool,
true), `sales.audit.export_retention_days` (30–3650, 365), `sales.audit.seal_interval_hours`
(1–168, 24). The default SLA plan is a text value on the installation row, changed through the SLA
save with `is_default: true`.

## 5. Tables and data reset

| Table | Reset |
|---|---|
| `installation` | KEEP: this installation's own record (version, setup completion, default SLA plan). |
| `installer_runs` | Deleted with the sites part: the journal of past runs. |
| `installation_licenses` | KEEP: the license of this installation. |
| `installation_setup_steps` | KEEP: the setup record of this installation. |
| `installation_backups` | Deleted with the sites part: the journal of backup runs. |
| `installation_restores` | Deleted with the sites part: drills and restore requests. |
| `installation_audit_exports` | KEEP: the sealed export journal is audit evidence; it grows by the reset row only. |
| `installation_audit_seals` | KEEP: the seal journal is audit evidence; it grows by the reset row only. |
| `support_sla_policies` | KEEP: configuration, kept by a reset. |
| `support_cases` | Deleted with the sites part: operational cases. |
| `support_case_events` | Deleted with the sites part: the case journal. |

## 6. Migration numbers (merge-time plan)

9960–9968 are free on main (highest migration on main is 9611) and absent from the open-PR titles
checked 2026-12-11 (newest 800, plus the 96xx/97xx scan of the following pages). The parallel
bundles J-1..J-4 were told to use numbers ≥9640; 9960–9968 sit above the live claims 9640/9641
(#3903, #3909) and 9650 (#3807). If a parallel bundle claims a number in 9960–9968 first, this
bundle renumbers before merge — only one PR per number can keep it. The bundle lands at 0.15.9968
(each of migrations 9965–9968 moves the installation row to its contract version).

## 7. What was verified live before this PR

Main head `490bead900c28ed4e15e866da6043eeb061a09f8` (2026-12-11). The installer scripts
(`update.sh`, `rollback.sh`, `pre-update-backup.sh`, `migration-checksums.sh`) and the
`installer-migration-glob` test were read: numeric migration folders apply in order, checksums are
recorded on first run. The backup `backup_ok` predicate and the `export.max_rows` cap were read from
the code (`backup-settings.service.ts`, `logs.service.ts`). The audit chain exists (`audit_log_chain`
in `docs/ops/data-reset.md`; `log_audit_chain_seq` in `logs.service.ts`). The settings catalogue
kinds are int, int_list and bool only (`admin_save_system_values` rejects the rest), which is why
the default SLA plan lives on the installation row. The M365 SSO/SCIM preset is migration 8109 on
main. GitHub code search returned 403 during the review and was not retried.


Engine unification (package D): the wizard is a consumer only — branding/trial values live in #4024 (`client.branding`, `client.trial`), checklist/import in #4025 (`client_setup.commercial_checklist`, `client_setup.migration_import`), backup drive settings in 8860 (`backup.*`). `setup_status()` reads them as `consumed_settings` (null until the owner merges); branding/backup steps store status only, never a choice copy. Merge after #4024/#4025 for those reads to populate; no duplicate store is created here.

## Worker deployment truth (C4-20261215-16)

The worker is the same API binary run with `PROCESS_ROLE=worker` and no HTTP
port. Scheduled work runs on in-process timers owned by the jobs registry
(`jobs.service`, the job registry and its run journal); there is no external
queue broker (no Redis/BullMQ dependency) and no separate worker container
image to install. On-prem sizing therefore scales the worker role as extra
processes of the same binary against the same PostgreSQL database, and the
installer must not promise a queue service that does not exist. If a durable
external queue is ever adopted, it lands as a settings-gated replacement of
the timer dispatch behind the same job registry, not as a second scheduler.
