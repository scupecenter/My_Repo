# 03 — Architecture and Data

> **Document status:** this guide describes the installed Telecom Asset Lifecycle Management (ALM) Platform, its data protection, and activation from Settings.

## 1. Stack and deployment

The product is the Telecom Asset Lifecycle Management (ALM) Platform, installed
from code on the customer's own server. Its hierarchy is Steering Committee,
Portfolio Management, direct projects or optional Programs, PMO & Governance,
Project Delivery (PMIS), Asset Handover & Custody, and Operations &
Maintenance (O&M). Decommission / Refresh proposals return from O&M to
Portfolio Management and the Steering Committee. Shared Data Platform and
Shared Intelligence sit beneath every layer.

| Layer | Choice |
|---|---|
| Web and mobile | React, TypeScript, Vite, Tailwind, Radix, TanStack Query and Table, English/Arabic with RTL; the mobile app reuses the web surface through Capacitor except where a native capability is required |
| API | NestJS on Node.js 24; contract-first REST under `/api/v1` |
| Database | PostgreSQL 16 through Prisma, with raw SQL for row-level security, triggers, and definer functions |
| Background work | Database-backed durable jobs and the single automation event outbox in the worker process; no parallel queue |
| Files | Local storage or S3-compatible storage on the customer's infrastructure, encrypted and scanned through one pipeline |
| Sign-in | Local sign-in, or SSO/SCIM configured in Settings |
| Tests | Vitest, Supertest, Playwright, database-security and contract gates |
| Deployment | On-premise installation on the customer's server; no multi-tenant cloud copy and no metering |

**Services:** proxy, web, API, worker, PostgreSQL, and the configured file
store. The API and worker are the same application in two process roles. A
standby server receives database WAL streaming and file replication when the
customer provisions one.

**Contract:** `contracts/openapi.yaml` is the contract of record. An endpoint,
field, or error code is added there before the code that uses it; the web API
types are generated from that contract.

## 2. Component diagram

```mermaid
flowchart LR
  U[Browser or mobile app] -->|HTTPS| P[proxy<br/>TLS]
  P --> W[web]
  P --> A[api]
  A --> DB[(PostgreSQL 16<br/>RLS + audit)]
  A --> M[(local or S3-compatible files)]
  WK[worker<br/>durable jobs + event outbox] --> DB
  WK --> M
  A -->|configured identity provider| E[SSO / SCIM]
  DB -. WAL streaming .-> SB[(standby server)]
  M -. replication .-> SB
  DB -. encrypted backup .-> OB[(backup target)]
```

## 3. Authentication flow

- The first System Admin is created by the installer and signs in locally.
- Administrators configure local sign-in, SSO, SCIM, MFA, password policy,
  account recovery, lockout, and step-up rules in Settings.
- External identity prerequisites (app registration, consent, tenant policy,
  and MFA enforcement) belong to the customer. Secrets entered for the
  connection are sealed and never displayed again.
- Sessions are server-side and cookie-based for the web surface, with CSRF
  protection on writes. Sensitive actions require step-up re-authentication.
- A new account sees no project data until an administrator assigns its
  position, project, region, module, and permission scope.

## 4. Authorization and row-level security (RLS) in plain terms

- **What can a person see?** Their permission is the union of their active assignments, **each limited to its own regions and modules** (B3). A site outside their scope answers "not found" (404). (ADR 0003)
- **What can they do?** A permission grid (view, create, edit, delete, approve, export, import, download documents, audit log, administer) applied per module and region; then **Matrix eligibility** for workflow actions; then **field** rules (hidden or read-only). (ADR 0003)
- **RLS = row-level security in PostgreSQL:** the server sets the allowed regions for each transaction and the database itself returns only permitted rows, failing "closed" (no rows) if nothing is set. It is a second layer protecting against a bug in the server logic. (ADR 0003; erd.md)
- **Identity writes** (users, assignments, groups, delegations, permission profiles) are never written directly; they go through database functions that check: no self-granting, nothing wider than the actor's own rights, no re-delegation, at least one active admin always, and they write the audit row in the same transaction. (ADR 0003 §7)
- Permission scopes never cross: a grant for one project, region, or module does not widen another grant. Contractor and customer isolation is enforced by the same database rules.

## 5. Main data entities

Source: `db/erd.md`, Prisma, and the generated relations-map appendix. Field names are snake_case.

| Area | Main entities |
|---|---|
| **Identity and permissions** | `users`, `roles`, `sub_roles`, `user_role_assignments` (+ regions/modules/profiles), `groups`, `group_members`, `delegations` (+ grants/regions), `permission_profiles`, `permission_grants`, `field_permissions`, `regions` |
| **Sites and clusters** | `sites`, `clusters`, `rf_design_records`, `acquisition_candidates` |
| **Workflow and tasks** | `workflow_definitions` (versions), `stage_definitions` (milestones), `phase_gate_rules` (gates), `task_definitions`, `task_predecessors`, `task_instances`, `workflow_steps`, `comments`, `external_parties`, `external_teams` |
| **Matrix** | `matrix_cells`, `matrix_cell_assignees` |
| **Documents and QC** | `document_types`, `document_type_placements`, `document_slots`, `document_files` (all versions), `snag_types`, `snags`, `snag_photos` |
| **Templates and import** | `template_definitions`, `template_versions`, `import_batches`, `import_batch_rows` |
| **Baseline and change** | `baseline_versions`, `baseline_entries`, `change_requests` (suspension/resumption) |
| **Registers** | `procurement_records`, `grid_power_records`, `optical_fiber_records`, `permit_records`, `warehouse_items`, `warehouse_serials`, `warehouse_site_qty`, `quality_inspections`, `issues`, `risks`, `readiness_handover`, `as_built_records`, `meetings`, `meeting_actions` |
| **Versioned settings** | `work_calendars`, `holidays`, `sla_rules`, `weight_sets`, `weight_activities`, `weight_items`, `progress_snapshots`, `field_definitions`, `field_list_values`, `settings` |
| **Logs and notifications** | `audit_log`, `system_log`, `notifications` |

**Design points that matter to the customer:**
- Milestones and gates have a **stable code** and a Master export column; sites carry a workflow version and never change it silently. (ADR 0010)
- A task keeps the SLA version, document slot set and field set that applied when it opened. (ADR 0007)
- Custom fields are stored in a JSONB column with a validator, and are deactivated, never deleted. (erd.md, ADR 0009)
- Weight sets are checked by the database to total 100% before publishing, and weekly snapshots record the set used. (erd.md)
- Region-bearing registers carry `region_id` for RLS; global rows are marked explicitly. A site cannot be deleted in a way that orphans rows. (erd.md)
- `audit_log` and `system_log` deliberately have no foreign keys, so deleting or deactivating a row can never touch history. (erd.md)

## 6. Audit and logs

- **Audit log (`audit_log`):** written in the **same transaction** as the change; if the insert fails, the change fails. It covers every state change, plus file downloads and exports, sign-in/out and step-up, and break-glass use. Before/after values hold only the changed fields. (ADR 0006)
- **Never edited or deleted:** triggers block UPDATE/DELETE/TRUNCATE, privileges are revoked from the application account, the table has a different owner, and it is partitioned by year. A **hash chain** exposes tampering; a nightly check writes the last hash to the System Log and the backup manifest, and a broken chain emails the admins. Kept **10 years**. (ADR 0006)
- **Reading:** needs the `view_audit` grant and is filtered by the reader's regions (B4); there is no edit or delete endpoint and none will be added. A CSV export records itself. (ADR 0006)
- **System log (`system_log`):** technical events (rejected templates, sign-in and MFA refusals, break-glass attempts, job and email failures, UI errors, chain checks), with a request id `X-Request-Id`; tokens and passwords are scrubbed. Partitioned monthly; anything older than **12 months** is dropped automatically by an account that has no rights on the audit log. The two logs share only `request_id`. (ADR 0006)

## 7. Backups, RPO and RTO

| Item | Value | Source |
|---|---|---|
| RPO | 15 minutes (WAL archiving every 15 min plus a nightly full backup) | owner-answers-2026-11-04.md |
| RTO | 4 hours in working hours, standby server, and a restore drill **every quarter** | owner-answers-2026-11-04.md |
| Retention | 14 daily, 8 weekly, 12 monthly, plus a copy in another building | owner-answers-2026-11-04.md |
| Encryption | Encrypted backups; MinIO encryption with a KES key on the same server and an offline key backup | owner-answers-2026-11-04.md, ADR 0008 |
| Files | MinIO replication to the standby plus a nightly encrypted copy to the other building | ADR 0008 |
| Project data | Life of the project plus 10 years | owner-answers-2026-11-04.md |

Backup, restore, restore-drill, and key-rotation procedures are in guide 11 and the operations runbook. A backup is not accepted until a restore drill reads it back.

## 8. Integrations and activation

External services are completed in the product and off by default. For each
one, an administrator enters the connection data and sealed secret in
Settings, runs Test Connection, activates only after that exact configuration
passes, and can deactivate or delete it from the same screen. Editing the
connection invalidates the previous test.

| Area | Activation rule |
|---|---|
| Identity | Local sign-in, SSO, SCIM, MFA, and step-up are Settings-controlled; customer app registration and consent are prerequisites. |
| Mail and messaging | Provider, sender, channel, templates, ceilings, delivery log, retry, and dead-letter are configured on screen. |
| Meetings, Connect, and mobile | Connect is an independent product service; external meeting and calling providers activate from Settings and link back to the same records. |
| ERP, projects, documents, and signing | Field mapping, conflict policy, linked entities, schedules, webhooks, and delivery logs are configured on screen; inbound data applies through existing registers and engines. |
| Maps, weather, monitoring, storage, and backup | Keys and links are sealed in Settings; no server file or environment variable is edited to activate them. |
| AI and Ask | Providers, scopes, ceilings, and the kill switch are Settings-controlled. AI reads only what the signed-in user may read, cites its sources, and never executes a sovereign act. |

No connector creates a parallel register, queue, ledger, or permission model.
Provider failures are logged, retried with backoff, and dead-lettered for
manual retry instead of failing silently.

## 9. What IT must provide

1. A production server, domain, TLS certificate, backup target, and, when
   required, a standby server.
2. Identity-provider app registration, consent, and MFA policy when SSO/SCIM
   is used.
3. External accounts, app registrations, consent, network reachability, and
   provider quotas for every connector the customer activates.
4. Backup storage and schedule, a copy in another building or equivalent
   separate target, and a quarterly restore drill.
5. Retention, antivirus, encryption-key custody, and signing-key decisions
   recorded in Settings or the operator runbook.
6. A second System Admin before MFA is enforced for the first.
