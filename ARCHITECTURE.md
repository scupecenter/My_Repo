# Architecture

The product is one Enterprise Project Management (EPM) system for telecom project management: a portfolio (PMO) governance and decision layer over a project execution (PMIS) layer that manages telecom sites (towers, telecom equipment, civil works) from acquisition to handover. Both layers share identity, permissions, settings, engines, reporting, and the same execution data. This page is the map: what the parts are, how they connect, where the rules are enforced, and where to read more. Section 8 contains a dated snapshot from `main` and commands to recount it.

The living C4 model is [`pmis/docs/architecture/c4/workspace.dsl`](pmis/docs/architecture/c4/workspace.dsl) (Structurizr), checked continuously in CI against `pmis/tools/quality/structurizr/inventory.json`; see [`pmis/docs/architecture/c4/README.md`](pmis/docs/architecture/c4/README.md). Where this page and the measured inventory disagree, the inventory and the code win and this page is corrected in the same carrier.

Two diagrams, never mixed: [`pmis/docs/architecture/merged-system.md`](pmis/docs/architecture/merged-system.md) is the official diagram of the merged system on `main` only, generated from the C4 export; [`pmis/docs/architecture/full-system.md`](pmis/docs/architecture/full-system.md) shows the whole system merged + unmerged with every component tagged merged or open with its carrier PR. Both, and the foreign-key appendix of [`pmis/docs/reference/relations-map.md`](pmis/docs/reference/relations-map.md) generated from the current migrations, are regenerated automatically by CI on every push to `main` (every merge), which refreshes the merged/open tags and uploads the regenerated files as the `architecture-regenerated` artifact for committing back; pull requests touching architecture inputs fail on drift (`architecture-diagrams` workflow, generator `pmis/tools/quality/architecture/generate-diagrams.mjs`).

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

The API modules under `pmis/apps/api/src` are grouped below by area; the table lists every one of the 136 tracked module folders.

| Group | Modules |
|---|---|
| Identity and access | `auth`, `sso`, `users`, `roles`, `permissions`, `matrix`, `access`, `delegations`, `groups`, `departments`, `assignments`, `invitations`, `regions`, `security`, `security-completion`, `presence` |
| Sites and the workflow | `sites`, `site-master`, `workflow`, `sla`, `calendar`, `scenario`, `reassignment`, `qc`, `master-import` |
| Registers and data | `registers`, `custom-registers`, `custom-fields`, `contractors`, `staff-registry`, `warehouse`, `issues`, `finance-hub`, `data-hub`, `data-quality`, `templates`, `search`, `views`, `kanban` |
| Documents and media | `document-lifecycle`, `documents`, `library`, `media`, `exports` |
| Work and collaboration | `daily-plan`, `follow`, `status-updates`, `messages`, `announcements`, `notifications`, `push`, `mail` |
| Dashboards and insight | `dashboard`, `insights`, `me` |
| Platform | `settings`, `logs`, `jobs`, `ops`, `config`, `db`, `common` |
| PMO and governance | `pmo`, `pmo-allocation`, `pmo-baseline`, `pmo-benefits`, `pmo-demand`, `pmo-exports`, `pmo-features`, `pmo-foundation`, `pmo-governance`, `pmo-integration`, `pmo-path`, `pmo-predictive`, `pmo-reports`, `pmo-risk`, `pmo-wbs`, `pmo-wbs21`, `pmo14`, `approvals`, `approvals-engine`, `portfolio-insight`, `portfolios`, `projects`, `steering-committee` |
| Engines and shared surfaces | `engines`, `engines-hub`, `template-engine`, `entity-locks`, `excel`, `pdf`, `gis`, `maps`, `weather`, `health` |
| AI, Ask and Connect | `ai`, `ai-design48`, `ai-governance52`, `ai-qal22`, `ask`, `connect-advanced`, `connect-ask`, `connect-mobile`, `integrations`, `imports` |
| Operations and insight | `acceptance`, `advanced-ops`, `attendance`, `automation-ops`, `automation-suite`, `automation-tower`, `bi`, `board-pack`, `capacity`, `comments`, `contract-lifecycle`, `field-forms`, `file-limits`, `intake`, `knowledge`, `knowledge-base`, `labels`, `mailbox`, `meeting-carry`, `meetings`, `perf`, `platform`, `record-templates`, `relations`, `reports`, `rollout-plan`, `sales-readiness`, `schedules`, `time`, `voice`, `wiki` |

Each module has its endpoints in the contract, its tests in `pmis/apps/api/test` and, where it has a screen, its page in `pmis/apps/web/src/pages`.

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

The checks GitHub requires for `main` are listed in [Contributing](CONTRIBUTING.md#ci). RLS coverage is one of those required branch checks. See [`pmis/infra/README.md`](pmis/infra/README.md) and [ADR 0018](pmis/docs/adr/0018-delivery-process.md) for the delivery process.

## 8. Numbers and how to recount them

<!-- architecture-snapshot: {"migrations": 1111, "mirrors": 1111, "models": 246, "enums": 35, "paths": 2479, "operations": 3073, "apiDirs": 137, "webPages": 471, "apiTests": 903, "webTests": 738} -->
| Fact | Value on 2026-12-25 | Recount |
|---|---|---|
| Prisma migrations | 1111 folders, highest `999991` | `ls pmis/apps/api/prisma/migrations \| grep -c '^[0-9]'` |
| SQL mirrors | 1111 files, highest `999991` | `ls pmis/db/sql \| grep -c '^[0-9]'` |
| Prisma models and enums | 246 and 35 | `grep -c '^model ' pmis/apps/api/prisma/schema.prisma` |
| API paths and operations | 2479 and 3073 | `grep -cE '^  /' pmis/contracts/openapi.yaml` (paths), `grep -cE '^    (get\|post\|put\|patch\|delete):' pmis/contracts/openapi.yaml` (operations) |
| API module folders | 137 | `ls -d pmis/apps/api/src/*/ \| wc -l` |
| Web pages | 471 entries in `pmis/apps/web/src/pages` | `ls pmis/apps/web/src/pages \| wc -l` |
| API test files | 903 | `find pmis/apps/api/test -name '*test.ts' \| wc -l` |
| Web test files | 738 | `find pmis/apps/web/src -name '*.test.ts*' \| wc -l` |

These numbers are recounted by the architecture gate
(`pmis/tools/quality/architecture/check-architecture.mjs`, C4-20261215-02);
a change that moves a number updates this table and the snapshot marker in
the same pull request, or the gate fails.

The contract version is the `version:` line (line 4) of `pmis/contracts/openapi.yaml`. Each change adds a line to the Versions list inside it; the highest number in that list is the current contract.

## 9. Latest audit state (2026-12-25)

**Current state (2026-12-25):** `main` is `ed327165baab` after merge #4431 (architecture gates inventory recount after #4426/#4423). Since the 2026-12-24 17:32 EET snapshot, 16 pull requests have merged on `main`: #4401 (Authority & Tolerance Matrix), #4396 (Relationship & Trigger Impact View), #4395 (E2E business simulation), #4402 (PMO Command Center and proposal-only Copilot templates), #4399 (architecture snapshot recount), #4397 (Event Coverage Registry), #4403 (link-trigger proposal loop), #4380 (automation reliability OPS-01..05), #4427 (main quality-gates repair), #4058 (SSO/SCIM completion: Entra OIDC, SAML, SCIM test/verify, single logout), #4330 (Push activation and mail API providers Resend/SendGrid/Mailgun), #1812 (Slack unification), #4406 (register centralization items 52-68: field assignments, isolation, lifecycle, de-mix), #4426 (UI/UX unification items 140-149), #4423 (What-If scenarios: save, compare, approve, apply) and #4431. The agreed ledger total is 145 and its Coding is executed and uploaded; checking, merging and operational acceptance continue separately in parallel, and uploaded is not merged, green-main or operationally accepted. `main` is red on its head check runs (29 runs: 25 success, 1 skipped, 3 failure): `SonarQube Community (temporary in-job server, ratchet gate)`, `Structurizr/C4 model and drift check` and `Knip + jscpd + Spectral (shrink-only ratchet gate)`; none of the 3 failures is one of the 8 required branch-protection contexts, and each red gate is a repair item to fix without weakening the gate or raising its baseline. Branch protection measured live on 2026-12-25: exactly the 8 required contexts, `strict=false`, required approving reviews 0, conversation resolution required, force-push and branch deletion forbidden, and `enforce_admins=false`; `enforce_admins=true` is enabled only after `main` is proven green (items 15/28 activation, open carrier #4428). Open pull requests measured live on 2026-12-25: 2486, with 0 drafts; open carriers include #4404 (Project Board), #4405 (governance roles), #4268 (AI/Ask governance), #4303 (Jira single carrier), #4272 (ERP union), #4408 (mobile companion), #4425 (automation engine priority and Cross-Control), #4424 (diagram regeneration), #4428 (enforce_admins activation) and #4429 (six-digit migration numbers in the reservation and merge gates). Merging continues one carrier at a time on exact-head 8/8 required checks and audit, duplicates close only on 100% proof, and #3497 (the `pmis/` to `sham/` rename) merges absolutely last. The canonical Master record remains the source of truth for item ownership and status.

What the audit changed in the picture: Steering Committee is merged on
`main` above PMO (#4050), with committee decision links reading it (#3980 merged);
central registers live in the PMO layer as the single source of truth and
appear inside each project filtered to that project's data and permissions
(#4068 merged), Site Hub and Dismantle being perspectives on the same source,
never a second register (#1156 merged); one engine per concern behind
declared module boundaries, one settings gateway, and one event bus with
order, dedupe, retry and dead-letter handling (#4068); a single SSO stack
(Entra/OIDC/SAML/SCIM, #4058) over identity RLS with no permissive read
policies (#2948); secure payment and a licence bound to the installation
fingerprint with sealed vendor keys (#4067); security headers,
empty-default CORS, a production guard and a unified security/audit log
(#1355); password policy (#3902), session security (#3378) and account
recovery/lock (#3682) enforced from settings; AI/Ask governance with
settings-raisable cost caps (#4059, #4056); signed Excel templates and
webhook replay protection; published worker and backup with restore drill
(#841), offline install and explicit-failure rollback (#4030), external
monitoring (#2734), a blocking performance budget with no fixed system
limit (#1488), declared permission precedence (#3455), and exact-head
merge gates with generated hot files and reserved migration numbers.
Since the 2026-12-24 snapshot, register centralization (#4406), UI/UX unification (#4426), What-If scenarios (#4423), SSO/SCIM completion (#4058), Slack unification (#1812) and Push/mail activation (#4330) have also merged on `main`; the section 8 counts were recounted after those merges in #4431. Component-by-component merged/open tags are in
[`pmis/docs/architecture/full-system.md`](pmis/docs/architecture/full-system.md).

## 10. Where to read next

[`pmis/docs/README.md`](pmis/docs/README.md) is the index of every document folder. New here: read [`pmis/README.md`](pmis/README.md), then [`pmis/HANDOVER.md`](pmis/HANDOVER.md).
