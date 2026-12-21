# Architecture

The product is one system for telecom project management: a portfolio (PMO) governance and decision layer over a project execution (PMIS) layer that manages telecom sites (towers, telecom equipment, civil works) from acquisition to handover. Both layers share identity, permissions, settings, engines, reporting, and the same execution data. This page is the map: what the parts are, how they connect, where the rules are enforced, and where to read more. Section 8 contains a dated snapshot from `main` and commands to recount it.

The living C4 model is [`pmis/docs/architecture/c4/workspace.dsl`](pmis/docs/architecture/c4/workspace.dsl) (Structurizr), checked continuously in CI against `pmis/tools/quality/structurizr/inventory.json`; see [`pmis/docs/architecture/c4/README.md`](pmis/docs/architecture/c4/README.md). Where this page and the measured inventory disagree, the inventory and the code win and this page is corrected in the same carrier.

## 1. The system in one picture

```mermaid
flowchart LR
  U[Browser<br/>staff of the company] -->|HTTPS, internal| P[proxy<br/>TLS]
  P --> W[web<br/>React static files]
  P --> A[api<br/>NestJS]
  A --> DB[(PostgreSQL 16<br/>row-level security, audit)]
  A --> M[(MinIO or local disk<br/>documents and photos)]
  WK[worker<br/>same API binary, PROCESS_ROLE=worker] --> DB
  WK --> M
  WK --> SMTP[mail relay<br/>SMTP]
  A -->|OIDC| E[Microsoft Entra ID<br/>sign-in]
  DB -. WAL stream .-> SB[(standby server)]
  M -. replication .-> SB
  DB -. encrypted nightly copy .-> OB[(copy in another building)]
```

Dotted lines are backup and replication. The deployment details are in [`pmis/docs/customer/03-architecture-and-data.md`](pmis/docs/customer/03-architecture-and-data.md) (Arabic and English) and the install and update steps in [`pmis/docs/ops/deploy-and-migrations.md`](pmis/docs/ops/deploy-and-migrations.md).

## 2. Layers and where each rule lives

| Layer | Folder | What it does | What it must not do |
|---|---|---|---|
| Contract | `pmis/contracts/openapi.yaml` | The contract of record: every path, field and error code. It is written before the code that uses it. | Nothing exists in the API that the contract does not list. |
| Web | `pmis/apps/web` | React, TypeScript, Vite, Tailwind. Types are generated from the contract (`npm run gen:api`). English and Arabic with right-to-left layout. | It never decides who may do what; it shows what the API allows. |
| API | `pmis/apps/api` | NestJS and Prisma. One root module (`app.module.ts`) wires the area controllers and providers (section 4); the architecture gate caps its import count. Validation, orchestration, files, jobs, mail. | It does not hold permission rules; it asks the database. |
| Database | `pmis/db/sql`, `pmis/apps/api/prisma` | PostgreSQL 16. Row-level security by region and role, definer functions for writes, audit rows, the workflow and date calculations. | Nothing is deleted. Records are withdrawn, deactivated or superseded. |
| Jobs | `pmis/apps/api/src/jobs` and per-module processors | In-process timers and database-backed job rows in the worker process (same API binary, `PROCESS_ROLE=worker`, no HTTP port): mail, exports, thumbnails, scans, schedules. No external queue or cache dependency exists. | A job never runs with more rights than the user that caused it. |
| Operations | `pmis/infra`, `pmis/tools/install` | CI notes, backups, restore drills, installer and update scripts. | Nobody deploys without the owner's permission. |

Design principles: contract first, authorization enforced in the database, immutable history, configuration over code, additive migrations only, nothing deleted. The binding rules are in [`pmis/docs/spec/owner-answers-2026-11-04.md`](pmis/docs/spec/owner-answers-2026-11-04.md); a decision there changes only through an ADR in [`pmis/docs/adr`](pmis/docs/adr).

## 3. How a request is handled

```mermaid
sequenceDiagram
  participant B as Browser
  participant A as API
  participant D as PostgreSQL
  B->>A: request with the session cookie (CSRF token on writes)
  A->>A: check session, step-up when the action needs it
  A->>D: set the acting user and region scope for this transaction
  A->>D: call a function or run a query
  D->>D: row-level security, rights from the responsibility matrix
  D-->>A: rows, or a refusal with a stable error code
  A-->>B: answer in the contract format (problem format on errors)
```

Rights are not coded in the API. They come from the responsibility matrix (module, screen and action per role, with regions and delegations), resolved in the database by the permission functions. A pull request never widens a permission. See [`pmis/docs/adr/0003-authorization.md`](pmis/docs/adr/0003-authorization.md) and the matrix tables in [`pmis/db/erd.md`](pmis/db/erd.md).

## 4. Modules of the API

The API modules under `pmis/apps/api/src` are grouped below by area. The complete folder inventory after the groups is generated from the code and drift-checked in CI (ARCH46-46); where the hand groups and the generated inventory disagree, the inventory and the code win.

| Group | Modules |
|---|---|
| Identity and access | `auth`, `users`, `roles`, `permissions`, `matrix`, `access`, `delegations`, `groups`, `departments`, `assignments`, `invitations`, `regions`, `security`, `presence` |
| Sites and the workflow | `sites`, `site-master`, `workflow`, `sla`, `calendar`, `scenario`, `reassignment`, `qc`, `master-import` |
| Registers and data | `registers`, `custom-registers`, `custom-fields`, `contractors`, `staff-registry`, `warehouse`, `issues`, `finance-hub`, `data-hub`, `data-quality`, `templates`, `search`, `views`, `kanban` |
| Documents and media | `documents`, `library`, `media`, `exports` |
| Work and collaboration | `daily-plan`, `follow`, `status-updates`, `messages`, `announcements`, `notifications`, `push`, `mail` |
| Dashboards and insight | `dashboard`, `insights`, `me` |
| Platform | `settings`, `logs`, `jobs`, `ops`, `config`, `db`, `common` |

Each module has its endpoints in the contract, its tests in `pmis/apps/api/test` and, where it has a screen, its page in `pmis/apps/web/src/pages`.

<!-- architecture-map:start -->

Generated from the code by `pmis/tools/quality/architecture/generate-architecture-map.mjs` — do not edit by hand; run it and commit the result. Drift fails `--check` in CI. 123 API module folders, 934 migrations, 933 SQL mirrors, 438 web page entries, 758 API test files.

| API module folder | TypeScript files | Controllers | Services |
|---|---:|---:|---:|
| `acceptance` | 1 | 0 | 0 |
| `access` | 1 | 0 | 1 |
| `advanced-ops` | 2 | 1 | 1 |
| `ai` | 29 | 7 | 7 |
| `ai-design48` | 38 | 10 | 11 |
| `ai-governance52` | 3 | 1 | 1 |
| `ai-qal22` | 3 | 1 | 1 |
| `announcements` | 2 | 1 | 1 |
| `ask` | 9 | 1 | 1 |
| `assignments` | 2 | 1 | 1 |
| `attendance` | 6 | 2 | 2 |
| `auth` | 27 | 2 | 15 |
| `bi` | 12 | 3 | 3 |
| `board-pack` | 3 | 1 | 1 |
| `calendar` | 2 | 1 | 1 |
| `capacity` | 2 | 1 | 1 |
| `comments` | 1 | 0 | 0 |
| `common` | 30 | 0 | 0 |
| `config` | 2 | 0 | 0 |
| `connect-advanced` | 2 | 1 | 1 |
| `connect-ask` | 3 | 1 | 1 |
| `connect-mobile` | 6 | 2 | 2 |
| `contract-lifecycle` | 5 | 1 | 1 |
| `contractors` | 12 | 4 | 5 |
| `custom-fields` | 2 | 1 | 1 |
| `custom-registers` | 2 | 1 | 1 |
| `daily-plan` | 2 | 1 | 1 |
| `dashboard` | 81 | 29 | 31 |
| `data-hub` | 2 | 1 | 1 |
| `data-quality` | 2 | 1 | 1 |
| `db` | 9 | 0 | 4 |
| `delegations` | 3 | 1 | 1 |
| `departments` | 2 | 1 | 1 |
| `documents` | 27 | 4 | 10 |
| `engines` | 10 | 2 | 2 |
| `engines-hub` | 4 | 1 | 1 |
| `entity-locks` | 2 | 1 | 1 |
| `exports` | 12 | 2 | 4 |
| `field-forms` | 3 | 1 | 1 |
| `file-limits` | 4 | 1 | 1 |
| `finance-hub` | 7 | 3 | 4 |
| `follow` | 2 | 1 | 1 |
| `groups` | 2 | 1 | 1 |
| `health` | 1 | 0 | 0 |
| `imports` | 3 | 0 | 0 |
| `insights` | 4 | 2 | 2 |
| `intake` | 2 | 1 | 1 |
| `integrations` | 15 | 5 | 5 |
| `invitations` | 2 | 1 | 1 |
| `issues` | 2 | 1 | 1 |
| `jobs` | 10 | 1 | 4 |
| `kanban` | 2 | 1 | 1 |
| `knowledge` | 3 | 1 | 1 |
| `knowledge-base` | 3 | 1 | 1 |
| `labels` | 2 | 1 | 1 |
| `library` | 4 | 1 | 1 |
| `logs` | 5 | 2 | 2 |
| `mail` | 6 | 1 | 1 |
| `mailbox` | 3 | 1 | 1 |
| `master-import` | 6 | 1 | 2 |
| `matrix` | 2 | 1 | 1 |
| `me` | 6 | 1 | 4 |
| `media` | 6 | 3 | 3 |
| `meeting-carry` | 3 | 1 | 1 |
| `meetings` | 4 | 2 | 1 |
| `messages` | 7 | 3 | 1 |
| `notifications` | 15 | 2 | 3 |
| `ops` | 4 | 2 | 2 |
| `pdf` | 1 | 0 | 1 |
| `perf` | 11 | 3 | 3 |
| `permissions` | 4 | 1 | 1 |
| `platform` | 12 | 0 | 8 |
| `pmo` | 4 | 1 | 1 |
| `pmo-allocation` | 7 | 1 | 1 |
| `pmo-baseline` | 9 | 1 | 1 |
| `pmo-benefits` | 5 | 1 | 1 |
| `pmo-demand` | 2 | 1 | 1 |
| `pmo-exports` | 5 | 1 | 1 |
| `pmo-features` | 18 | 3 | 2 |
| `pmo-foundation` | 5 | 2 | 1 |
| `pmo-governance` | 4 | 1 | 1 |
| `pmo-integration` | 2 | 1 | 1 |
| `pmo-path` | 26 | 5 | 4 |
| `pmo-predictive` | 3 | 1 | 1 |
| `pmo-reports` | 6 | 2 | 2 |
| `pmo-risk` | 6 | 1 | 1 |
| `pmo-wbs` | 11 | 1 | 1 |
| `pmo-wbs21` | 4 | 1 | 1 |
| `pmo14` | 3 | 1 | 1 |
| `portfolio-insight` | 4 | 1 | 1 |
| `portfolios` | 2 | 1 | 1 |
| `presence` | 1 | 1 | 0 |
| `push` | 2 | 1 | 1 |
| `qc` | 2 | 1 | 1 |
| `reassignment` | 3 | 1 | 2 |
| `record-templates` | 2 | 1 | 1 |
| `regions` | 2 | 1 | 1 |
| `registers` | 32 | 12 | 14 |
| `relations` | 10 | 4 | 5 |
| `reports` | 12 | 3 | 3 |
| `roles` | 2 | 1 | 1 |
| `rollout-plan` | 3 | 1 | 1 |
| `sales-readiness` | 6 | 1 | 1 |
| `scenario` | 2 | 1 | 1 |
| `schedules` | 3 | 1 | 1 |
| `search` | 3 | 1 | 1 |
| `security` | 22 | 11 | 9 |
| `settings` | 76 | 32 | 32 |
| `site-master` | 6 | 2 | 2 |
| `sites` | 9 | 3 | 5 |
| `sla` | 2 | 1 | 1 |
| `staff-registry` | 2 | 1 | 1 |
| `status-updates` | 4 | 2 | 2 |
| `template-engine` | 2 | 1 | 0 |
| `templates` | 6 | 1 | 3 |
| `time` | 2 | 1 | 1 |
| `users` | 2 | 1 | 1 |
| `views` | 6 | 1 | 2 |
| `voice` | 4 | 1 | 1 |
| `warehouse` | 7 | 2 | 5 |
| `weather` | 4 | 1 | 1 |
| `wiki` | 3 | 1 | 1 |
| `workflow` | 17 | 3 | 8 |

<!-- architecture-map:end -->

## 5. The data model

- **Sites and the pipeline.** One record per site; a versioned workflow definition gives it stages (milestones), gates and tasks. A site never changes workflow version silently. See [`pmis/docs/adr/0004-workflow-engine.md`](pmis/docs/adr/0004-workflow-engine.md) and [`0010`](pmis/docs/adr/0010-versioned-workflow-definition.md).
- **Registers.** A generic framework: `register_definitions` and `register_fields` describe a register; records live in `register_records` (one row per version) with their values in a JSON column. A link between registers is a field that holds the other record's id, kept by a database function. A register is added by configuration. See [`pmis/docs/spec/registers-and-streams.md`](pmis/docs/spec/registers-and-streams.md) and [`pmis/docs/reference/relations-map.md`](pmis/docs/reference/relations-map.md).
- **Links between registers.** The catalogue of register links is editable in Settings. See [`pmis/docs/reference/relations-map.md`](pmis/docs/reference/relations-map.md) for the map and the open proposals.
- **Documents.** Typed, versioned, immutable file history, withdrawn and never deleted, encrypted at rest and scanned for malware on upload. See [`pmis/docs/adr/0008-file-storage.md`](pmis/docs/adr/0008-file-storage.md) and the [runbook](pmis/infra/RUNBOOK.md).
- **Audit.** Every data and configuration change writes an audit row. See [`pmis/docs/adr/0006-audit-and-system-logs.md`](pmis/docs/adr/0006-audit-and-system-logs.md).
- **Entity diagrams.** [`pmis/db/erd.md`](pmis/db/erd.md).

```mermaid
flowchart TB
  S[Site] --> WF[Workflow version<br/>stages, gates, tasks]
  S --> REG[Register records<br/>acquisition, design, procurement, quality, risks, issues ...]
  REG <-->|links by record id| REG
  REG --> DOC[Documents and photos<br/>versioned, encrypted]
  S --> DOC
  CO[Companies<br/>contractors and other parties] --> REG
  WF --> DASH[Dashboards, reports, exports]
  REG --> DASH
  ALL[Audit log] -.-> S
  ALL -.-> REG
  ALL -.-> DOC
  MX[Responsibility matrix<br/>roles, regions, delegations] -.->|row-level security| S
  MX -.-> REG
  MX -.-> DOC
```

## 6. Cross-cutting parts

- **Sign-in and session.** Microsoft Entra ID (OIDC) and optional local sign-in, with optional two-factor. ADRs [0002](pmis/docs/adr/0002-authentication.md), [0012](pmis/docs/adr/0012-local-sign-in.md), [0014](pmis/docs/adr/0014-two-factor-totp.md).
- **Approvals.** Two levels: L1 Data Entry and L2 Data Reviewer and Approver (owner decision 2026-11-01).
- **Dates and SLA.** Calendars, gates and suspension windows are calculated in the database. ADR [0015](pmis/docs/adr/0015-gate-date-conditions.md).
- **Notifications.** A notification policy decides who is told what; each user has personal settings. See [`pmis/docs/ops/notification-policy.md`](pmis/docs/ops/notification-policy.md).
- **Templates and import.** Governed Excel templates, batch import with reconciliation, export. ADR [0005](pmis/docs/adr/0005-template-versioning-and-import.md).
- **Settings.** Every behaviour that an administrator may tune has a Settings page; the settings are versioned. ADR [0007](pmis/docs/adr/0007-configuration-versioning.md).
- **Reports and exports.** Dashboards and exports honour the `disable_export` lock and the user's rights. The Report Center decisions are in ADR [0016](pmis/docs/adr/0016-report-center.md).
- **Languages.** Every text has an English and an Arabic key (`pmis/apps/web/src/i18n`). Arabic is written in standard formal Arabic.

## 7. Quality gates

The [CI workflow](.github/workflows/ci.yml) covers API typecheck, lint, build and tests on PostgreSQL 16; web typecheck, lint, unit tests, build and Playwright end-to-end; OpenAPI lint; row-level security coverage; and installer script checks. The Changed areas job can skip API or Web on a pull request when its changes do not need those jobs. The [security workflow](.github/workflows/security.yml) scans secrets, code, dependencies and infrastructure.

The checks GitHub requires for `main` are listed in [Contributing](CONTRIBUTING.md#ci). RLS coverage runs independently of those branch requirements. See [`pmis/infra/README.md`](pmis/infra/README.md) and [ADR 0018](pmis/docs/adr/0018-delivery-process.md) for the delivery process.

## 8. Numbers and how to recount them

<!-- architecture-snapshot: {"migrations": 934, "mirrors": 933, "models": 231, "enums": 35, "paths": 1847, "operations": 2323, "apiDirs": 123, "webPages": 438, "apiTests": 758, "webTests": 675} -->
| Fact | Value on 2026-12-16 | Recount |
|---|---|---|
| Prisma migrations | 934 folders, highest `12234` | `ls pmis/apps/api/prisma/migrations \| grep -c '^[0-9]'` |
| SQL mirrors | 933 files, highest `12234` | `ls pmis/db/sql \| grep -c '^[0-9]'` |
| Prisma models and enums | 231 and 35 | `grep -c '^model ' pmis/apps/api/prisma/schema.prisma` |
| API paths and operations | 1847 and 2323 | `grep -cE '^  /' pmis/contracts/openapi.yaml` (paths), `grep -cE '^    (get\|post\|put\|patch\|delete):' pmis/contracts/openapi.yaml` (operations) |
| API module folders | 123 | `ls -d pmis/apps/api/src/*/ \| wc -l` |
| Web pages | 438 entries in `pmis/apps/web/src/pages` | `ls pmis/apps/web/src/pages \| wc -l` |
| API test files | 758 | `find pmis/apps/api/test -name '*test.ts' \| wc -l` |
| Web test files | 675 | `find pmis/apps/web/src -name '*.test.ts*' \| wc -l` |

These numbers are recounted by the architecture gate
(`pmis/tools/quality/architecture/check-architecture.mjs`, C4-20261215-02);
a change that moves a number updates this table and the snapshot marker in
the same pull request, or the gate fails.

The contract version is the `version:` line (line 4) of `pmis/contracts/openapi.yaml`. Each change adds a line to the Versions list inside it; the highest number in that list is the current contract.

## 9. Where to read next

[`pmis/docs/README.md`](pmis/docs/README.md) is the index of every document folder. New here: read [`pmis/README.md`](pmis/README.md), then [`pmis/HANDOVER.md`](pmis/HANDOVER.md).
