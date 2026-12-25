# Telecom Site Delivery Workspace

An Asset Lifecycle Management (ALM) platform for telecom delivery, combining PMO governance, PMIS delivery, Site Hub, and operations and maintenance across the full telecom asset lifecycle in one product: a Steering Committee above the PMO decides only above its delegation, the portfolio (PMO) layer governs strategy, investment, capacity, benefits and portfolio decisions, and the execution (PMIS) layer delivers projects and sites from acquisition and design through construction, integration, acceptance, and handover. The product is projects only, with no mandatory programme layer; a portfolio may contain projects. The PMO governs and reads the same execution data; it is not a separate product and does not replace project execution.

## Overview

Delivering a telecom site involves dozens of coordinated tasks across acquisition, civil works, telecom installation, power, and commissioning, each requiring evidence, approvals, and deadline tracking. The workspace is the single system of record for that work: it replaces spreadsheet-based tracking with a governed workflow, versioned documents, and real-time visibility across many regions and sites.

Every task in the system moves through a multi-level review-and-approval workflow. Documents are versioned and immutable. Every change is audited. Access is scoped by region and role down to the database row level.

## Current build state

**Current state (2026-12-25 15:13 EET):** `main` is `79504871c8c3` (descriptive-files refresh `b2f253419f38` on top of `69ec9ff328cd`, followed by neutral issue-tracker wording in `pmis/HANDOVER.md`) after merge #4303 (Jira single carrier, merged 2026-12-25 14:12:53 EET), preceded the same day by #4405 (governance roles seed, merged 12:47:49 EET) and #4441 (main quality-gates repair). Since the 2026-12-24 17:32 EET snapshot, merged pull requests also include #4380, #4427, #4058, #4330, #1812, #4406, #4426, #4423, #4431, #4268 (AI/Ask governance: hard `can_execute=false`, single Ask engine, `portfolio_id`) and #4272 (ERP union). The agreed ledger total is 173 with 0 dropped (Master decisions 588-591): items 150-156 are the governed AI actions system carried by open #4442; items 157-161 are the five review gap fixes in their own carriers (#4413, #4440, #4408, #4417 and merge preparation), audit PASS is confirmed for 0 of the 5; items 162-169 are executed and uploaded in open carriers #4444-#4452 (gap items 164-169 implemented and uploaded, unmerged) (change-control loop #4444/#4447, project founding/orchestration chain #4450/#4451, payment milestone linked to contract/PO/IPC #4451/#4452, meeting actions to tasks and the handover chain #4449/#4446, and critical NCR/Snag to Corrective Work Order to QA_ASSURANCE escalation #4445/#4448), with duplicate carriers resolved by folding unique diffs into the survivor and closing only on 100% no-loss proof; items 170-173 are recorded in the canonical Master record under decisions 588-591 and are not claimed merged, green or operationally accepted here. Decisions recorded 2026-12-25 14:47 EET: migration numbers 999993 and 999994 stay with #2836 (grid_power/optical_fiber forward fixes), so #4449 renumbered its migration, SQL mirror and reservation to 999996 (head `4cf1adb1cdc7`, open and unmerged) and #4452 renumbered its migration, SQL mirror and reservation to 999997 (head `92585241fb3f`, open and unmerged); items explicitly declared DEFERRED in the Master remain deferred to their stage, neither dropped nor reserved; merging continues one carrier at a time in the recorded sequence, on exact-head 8/8 required checks and audit PASS; #4428 (`enforce_admins` activation, items 15/28) runs only after `main` is proven green (0 failure, 0 pending), followed by protection read-back and direct-push refusal proof; and #3497 (the `pmis/` to `sham/` rename) merges absolutely last. `main` head checks measured live on 2026-12-25: 19 runs reported so far = 2 success, 2 failure, 2 skipped, 13 pending; the failures so far are Knip + jscpd + Spectral (shrink-only ratchet gate) and Structurizr/C4 model and drift check, so `main` is red and is not declared green; the open repair carrier is #4453, with no baseline raised and no gate weakened. Branch protection measured live on 2026-12-25: exactly the 8 required contexts, `strict=false`, conversation resolution required, force-push and branch deletion forbidden, and `enforce_admins=false`. Other open carriers include #4440 (capability registry, head `196de9f50fe1`), #4439 (register fold 45/45 and Settings doors, head `ad396c6c5394`), #4412 -> #4413 -> #4415 (contractor/vendor portal stack), #4408 (mobile role companion), #4417 (support centre and updater, head `0f7e6038d0f7`), #4404 (Project Board), #4425 (automation engine priority and Cross-Control), #4429 (six-digit migration numbers), #4443 (CI sharding) and #2836 (generic grid_power/optical_fiber registers). #3103 is closed and not merged. Checking, merging and operational acceptance continue separately in parallel; uploaded is not merged, green-main or operationally accepted. The last complete Drive code copy is `My_Repo-2026-12-25-14-14.tar.gz`, uploaded on 2026-12-25 at 14:14 EET, 368408507 bytes, 9534 refs, `main` snapshot `65ffa1652afa`, https://drive.google.com/file/d/1faDyATU02TWaocWS5kjk7PagwqRzRfvI/view?usp=drivesdk. The canonical Master record remains the source of truth for item ownership and status. The dated snapshot is in [`pmis/docs/STATUS.md`](pmis/docs/STATUS.md) and the reading order in [`pmis/HANDOVER.md`](pmis/HANDOVER.md).

## Product model

- **Steering Committee** — separate, above the PMO; decides only above its delegation.
- **Portfolio layer (PMO)** — portfolio governance, demand and funding decisions, prioritization and rebalancing, capacity, stage gates, risks, benefits, executive reporting, and the central registers and specialist hubs. All registers live in this layer as the single source of truth and appear inside each project filtered to that project's data and permissions.
- **Execution layer (PMIS)** — projects, Plan and Tasks, Site Hub (with Dismantle as a submenu perspective on the same source, never a second register), sites, workflow approvals, documents, quality, acceptance, and handover.
- **Shared services** — identity and row-level permissions, settings, workflow and automation engines, notifications, Report Center, Connect, mobile, AI and Ask, audit, licensing, and signed updates.

## Domain

The system models the standard telecom site-delivery pipeline:

- **Design** — RF design and detailed design deliverables.
- **Site acquisition** — candidate evaluation, surveys, and site acceptance.
- **Civil works (CW)** — foundations, towers, shelters, and site construction.
- **Telecom equipment (TE)** — installation, integration, and on-air readiness.
- **Power and utilities** — utility coordination and power-on evidence.
- **Quality, snags, and rectification** — quality checks with photo evidence rules.
- **Acceptance and handover** — readiness, handover/takeover, and as-built records.
- **Dismantle** — controlled decommissioning and site restoration.

## Key Features

- **Visit checklists**: tick-list items with a photo per item in the offline field forms, set in Settings > Documents > Form templates reading of Field forms (EN/AR). Plan `pmis/docs/plans/2026-11-29-visit-checklists.md`.
- **Workflow engine** with a three-level approval chain on every task, SLA calendars, deadline gates, and escalation.
- **Regional, row-level security**: every query is filtered by the user's regions and role directly in the database.
- **Document management**: typed, versioned documents with per-type rules (formats, sizes, photo evidence requirements), immutable file history, withdraw-not-delete semantics, and encrypted, virus-scanned file storage.
- **Generic register framework**: typed records with validation, child lists, file references, list catalogues, and governed import/export templates — new registers are defined by configuration, not new code.
- **Bilingual UI (English/Arabic) with full RTL support**, light and dark themes, and switchable view modes (list, wide table, board, feed, map, calendar, chart) chosen from one View menu, remembered per user and register, with saved views.
- **Row quick actions and key C**: when the pointer rests on a list row, small buttons show the controls the row already has (edit, assign, change status, duplicate); key C starts a new row (the inline add row of the screen, or its New button); both are switched on in Settings > Screens > Interface (off by default).
- **Pinned dashboard cards**: the star on a dashboard card pins it to your own list, and the pinned cards strip on the dashboard home lets you order and unpin them; the strip sits in the dashboard layout like every other card.
- **Pinned records and sites follow you**: record and site pins are kept in your profile pin list instead of one browser's storage, so they show on every device; the browser keeps the name, path and changed-since-you-opened-it dot, and a pin it has not seen fills in from the live read.
- **Dashboard screen settings**: Settings > Screens > Dashboard opens with a card that gathers the dashboard display options: a preview written with the saved format, the state of each option, a reset of all options to their defaults (with a reason), and a reset of the dashboard choices kept in this browser.
- **Dashboard print and export**: a printed dashboard or card can carry the filter it shows (tab, date, region, cluster, scenario, phase, stream, view), and cards that hold a table get a one-card CSV; both are off by default in Settings > Screens > Dashboard.
- **Dashboard keyboard and still page**: J and K move between the dashboard cards, and a still dashboard turns every transition, counter and chart animation off while it is open; reduced motion of the device or of Settings > Screens > Motion is always respected. Both options are off by default in Settings > Screens > Dashboard.
- **Dashboard Compare with, one period**: the Compare with period chosen in the dashboard filter bar can show its change on every headline card (milestones, On-Air, Final Closure, sites total, blocked gates) and be remembered per person; both options are off by default in Settings > Screens > Dashboard.
- **Dashboard default filter**: each person can save the dashboard filter they use most (for example their region) as their default; it applies when the dashboard opens without a filter, shows a label while active and can be removed. Off by default in Settings > Screens > Dashboard.
- **Dashboard empty state**: the dashboard can write "n/a" for a figure that is not available (never read as 0) and, when filters leave no sites, say so with a Clear filters button; both are off by default in Settings > Screens > Dashboard.
- **Dashboard number format**: every figure on the dashboard (cards, tables, finance summary, phase table) goes through one formatter; Settings > Screens > Dashboard sets the thousands separator (on by default) and Arabic-Indic digits (off by default).
- **Dashboards and reporting**: operational KPIs, workload, status updates, and scheduled exports.
- **Report Center**: a library of ready reports (by region, company and period, with grouping, totals and an as-of stamp) that reads through the same grants as the register screens.
- **Collaboration**: inbox, approvals queue, messages, announcements, and notifications.
- **Low-stock draft purchase request** (Warehouse > Reorder): an item at or under its reorder level offers a "Draft purchase request" link that opens the Procurement form prefilled; a person submits it. Details in `pmis/docs/customer/shortage-draft-purchase-request.md`.
- **Automation: company document expiry rule** (Settings > Automation > Rules): one alert per company document and expiry date, with its own days, document type, audience and EN/AR text. Details in `pmis/docs/customer/company-doc-expiry-rule.md`.
- **Registers that link to each other**: an editable catalogue of register links (Settings > Register links), custom registers defined in Settings, and a Tools and Equipment register.
- **Project insight**: Project Status with a detail card per activity (A1 to A8), phase quick filter and group-by Phase, progress forecast, a data quality report, a daily delay log and a site pack (one zip per site).
- **Notifications by policy**: a notification policy decides who is told what, and each user has personal settings (do not disturb, snooze).
- **What-If scenarios**: save, compare, approve and apply a scenario (merged #4423, migration 9700).
- **Register centralization and UI/UX unification**: central field assignments, project isolation and register lifecycle (items 52-68, merged #4406), and the unified interface surfaces (items 140-149, merged #4426).
- **Identity and channels**: SSO/SCIM completion with Entra OIDC, SAML, SCIM test/verify and single logout (merged #4058); Slack unification (merged #1812); Push activation with VAPID generation, test send and subscription administration, plus mail API providers Resend, SendGrid and Mailgun (merged #4330).
- **Governance and coverage views**: Authority & Tolerance Matrix (merged #4401), PMO Command Center with proposal-only Copilot templates (merged #4402), Event Coverage Registry (merged #4397) and Relationship & Trigger Impact View (merged #4396).
- **Media gallery** in the Library with grid, list, by-site and by-date views, remembered per user.
- **Report Center and Companies**: the Report Center with one A4 print layout, a report library, scheduled email and server PDF ([ADR 0016](pmis/docs/adr/0016-report-center.md)); one Companies page for contractors and their reports ([ADR 0017](pmis/docs/adr/0017-companies-page.md)).
- **Auditability**: a full audit log of data and configuration changes.
- **Field mode forms**: admin-defined offline forms with a signature, filled on site and sent once with the field queue (customer text `pmis/docs/customer/05-field-mode.md`).
- **Offline register entry in Field mode**: an admin opens registers for offline entry in Settings > Screens > Field mode; the site team fills the simple fields on the Field screen, the entry is queued on the device and sent through the normal register endpoints; a change to a record someone else changed first needs attention and overwrites nothing. Plan `pmis/docs/plans/2026-11-29-field-registers.md`.
- **Login card display settings**: admin control over what the sign-in card shows (render only, no change to authentication). Plan `pmis/docs/plans/2026-11-28-login-card.md`.
- **Small display features** (per device, Settings > Screens > Interface): copy-link button in record drawers, with chart PNG download, last-updated note, due dates in words, totals row and private notes added by their own changes. Details in `pmis/docs/customer/display-extras.md`.
- **Resource capacity planning**: planned load against capacity per team and period (plan `pmis/docs/plans/2026-11-28-capacity-planning.md`).
- **Login screen settings**: one or two columns, an information panel, up to six background images, an overlay, a frozen notice that blocks nobody, a preview (desktop, phone, light, dark, English, Arabic) and a reset. Plan `pmis/docs/plans/2026-11-29-login-screen.md`.
- **Operations**: installer and update scripts, automated database and file backups, and a tested disaster-recovery procedure.
- **Comment threads**: reply under a comment (one level) and attach a comment to one field of a task or register record. Switch and reply-notice rule in Settings > Alerts > Comment threads (default on, EN/AR). Plan `pmis/docs/plans/2026-11-29-comment-threads.md`.
- **Spreadsheet editing on the Site Master grid**: copy a range of cells, paste from Excel and fill down; every cell saves through the one-cell edit with its validation. Switch in Settings > Screens > Tables (default on) and per screen in the Layout panel (EN/AR). Plan `pmis/docs/plans/2026-11-29-range-edit.md`.
- **System health page**: a read-only overview for System Admins in Settings > Data (health answer, mail queue, last run of each job, last deployment, open alerts). Plan `pmis/docs/plans/2026-11-29-system-health.md`.
- **Training mode banner**: a switch in Settings > Data that shows a Training mode banner on every screen (EN/AR). It changes nothing else. Plan `pmis/docs/plans/2026-11-29-training-mode.md`.
- **Inbox triage**: Done and Later buttons, grouping by record or kind, a bulk bar and keys (D, L, U, X, J, K) on the Inbox; J, K and X also work on Approvals and My Work rows; the keys, what Later snoozes to and the default grouping are set in Settings > Screens > Interface (EN/AR). Done is mark as read, Later is the existing snooze. Plan `pmis/docs/plans/2026-11-29-inbox-triage.md`.
- **Phone layout**: a bottom tab bar (My Work, Approvals, Inbox, Sites, More), pull down to refresh and the + shortcuts within thumb reach on phones; each is switched in Settings > Screens > Interface (EN/AR), all off by default. Layout only. Plan `pmis/docs/plans/2026-11-29-field-first.md`.
- **Configuration changes**: a read-only list in Settings > Data of every change to the settings (who, when, why) with the value before and after. Plan `pmis/docs/plans/2026-11-29-config-diff.md`.

## Modules and Records

Derived from the running system:

| Area | What it covers |
|---|---|
| Sites | The site register: one record per site with its full task pipeline, streams, and status |
| Registers | Acquisition, RF design, procurement, utility coordination, permits & HSE, quality & snags, incidents, issues, risks, meetings, lessons learned, dismantle, as-built, readiness & handover, change control, invoices, financial advances, contractors, warehouse, fleet & assignments |
| Documents & Library | Typed document slots on tasks, sites, regions, and records; blank forms; generated documents; archive |
| Templates & Import | Governed Excel templates, batch import with reconciliation, and export |
| My Work | Personal queue, daily plan, approvals, follow-ups, and workload |
| Dashboard | Operational cards, progress curves, and drill-downs |
| Administration | Users, roles, permissions, departments, groups, delegations, settings, announcements |

## Architecture

The full map, with diagrams, is in [`ARCHITECTURE.md`](ARCHITECTURE.md).

- **API**: Node.js (NestJS) + Prisma, contract-first against an OpenAPI 3.1 specification — no endpoint exists without a contract entry.
- **Database**: PostgreSQL 16 with row-level security; migrations are mirrored SQL-first under `pmis/db/sql/`.
- **Web**: React + TypeScript + Vite + Tailwind, generated API types, MSW-mocked e2e tests.
- **Files**: pluggable storage (local or S3-compatible) with per-file encryption keys and virus scanning on upload.
- **Design system**: shared tokens (`pmis/design/tokens.*`) synced into the web app.
- **On-Air board of the regions**: a dashboard card that ranks the regions by the sites they took On-Air this month, with the streak in months; read only, switch in Settings > Screens > Motion (EN/AR). Spec `pmis/docs/spec/on-air-board.md`.

Design principles: contract-first, database-enforced authorization, immutable history, configuration over code, and no deletions (records are withdrawn, never erased).

## Repository Structure

```
pmis/
  apps/api        NestJS API, Prisma schema and migrations
  apps/web        React web app
  contracts/      OpenAPI specification (the contract of record)
  db/sql          SQL migrations and grants (mirror of the Prisma migrations)
  db/seed         Seed data
  design/         Design tokens, prototype, print forms
  docs/           Specs, ADRs, plans, handover notes
  infra/          CI notes, backup scripts, runbook
  tools/          Installer, capacity sizer, import tooling
  tests/          Database security test cases
  scripts/        Small helper scripts
```

## Getting Started

Prerequisites: Node.js 24 and PostgreSQL 16.

```bash
# API (from the repository root)
cd pmis/apps/api && npm ci
export TEST_PG_ADMIN_URL=postgresql://postgres:<password>@127.0.0.1:5432/postgres
export TEST_PG_APP_PASSWORD=<sham_app-password>
npm run typecheck && npm run lint && npm run build && npm test

# Web (runs against an in-browser mock layer; no API needed)
cd ../web && npm ci && npm run dev
npm run typecheck && npm run lint && npm test && npm run build
npm run e2e
```

A scripted installer (`pmis/tools/install/`) provisions a production server, including storage, backups, and updates.

### Installing on your own server (production)

1. Follow the customer guide [`pmis/docs/customer/10-installation-and-setup.md`](pmis/docs/customer/10-installation-and-setup.md) section 2 and the installer notes in [`pmis/tools/install/README.md`](pmis/tools/install/README.md): the installer creates the database, the roles, the environment file and the services on a clean Ubuntu server.
2. During installation, while no system administrator exists yet, the installer asks for the first administrator's name, email, employee number, optional phone and a 12-128 character password. That account is the first administrator; no separate sign-up step creates one afterwards.
3. Sign in for the first time with that email or employee number and password, then finish the setup wizard in Settings (section 3 of the customer guide). Create a second administrator before enabling two-factor authentication.
4. Upgrades, rollback, backup and restore are covered in section 5 of the customer guide and in [`pmis/infra/RUNBOOK.md`](pmis/infra/RUNBOOK.md).

## Documentation

- `ARCHITECTURE.md` — the system map with diagrams, layers, data model and current counts.
- `pmis/docs/README.md` — index of every document folder, the API contract and the runbooks.
- `pmis/README.md` — what each folder of the application holds.
- `pmis/HANDOVER.md` — current build state and reading order for implementers.
- `pmis/CHANGELOG.md` — every rule and feature change, newest first.
- `pmis/docs/adr/` — architecture decision records.
- `pmis/docs/spec/` — task catalogue, business rules, and user stories.
- `pmis/infra/RUNBOOK.md` — backup, restore, and disaster-recovery procedures.
- `pmis/docs/ops/README.md` — operations index (deploy, update, migration recovery, feature notes).

## Contributing

- Contract-first: every API change starts in `pmis/contracts/openapi.yaml`.
- Keep the Prisma migrations and their `pmis/db/sql/` mirrors identical.
- All checks must pass: API tests on PostgreSQL 16, web unit tests and Playwright e2e, contract lint, and installer shell checks.
- Database changes ship as forward-only migrations; destructive operations are reviewed separately.

## Security

Row-level security on every table, least-privilege database roles, audited configuration changes, encrypted file storage with upload-time virus scanning, and no secrets in the repository. Report issues privately to the maintainers.

## License

Private and proprietary. All rights reserved. No license is granted to use, copy, modify, or distribute this software without written permission from the owner.
- **Field mode forms and visit checklists**: admin-defined offline forms with a signature and tick-list items with a photo per item, filled on site and sent once with the field queue (customer texts `pmis/docs/customer/05-field-mode.md` and `pmis/docs/customer/visit-checklists.md`).
