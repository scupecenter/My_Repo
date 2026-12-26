# Telecom Asset Lifecycle Management (ALM) Platform

An on-premise Telecom Asset Lifecycle Management (ALM) Platform, built for telecom only. It unifies Portfolio and PMO governance, optional Programs, project Delivery (PMIS), and Operations & Maintenance (O&M) in one product, with shared registers, documents, reporting, and settings. A project may sit directly under the Portfolio or within an optional Program; governance and operations read the same governed data according to permission.

## Overview

The platform covers the full telecom asset lifecycle, from portfolio governance and planning through project delivery, acceptance and handover, and ongoing operations and maintenance. Projects, sites, assets, contracts, documents, and work records are managed in one governed system, with approvals, evidence, deadlines, and performance visible across regions according to permission.

Work moves through configured review and approval workflows. Documents are versioned, changes are audited, and access is scoped by role and organizational responsibility down to the database row level.

## Product model

The hierarchy is: Steering Committee, then Portfolio Management, then Direct Projects (without a Program) or optional Programs, then PMO & Governance, then Project Delivery (PMIS), then Asset Handover & Custody (PAC/HOTO/DLP/FAC, evidence, and ownership), then Operations & Maintenance (O&M: NOC, faults, PM/CM/EM, SLA, warranty, and spares). O&M feeds Decommission / Refresh proposals back to Portfolio and the Steering Committee. Below all layers sit the Shared Data Platform (registers, documents, assets, projects, custody, audit) and Shared Intelligence (AI, reports, dashboards, alerts, automation).

- **Steering Committee** — the highest level; separate and above the Portfolio, Programs, and PMO, and decides only above its delegation.
- **Portfolio** — demand and funding decisions, prioritization and rebalancing, capacity, risks, benefits, executive reporting, and the central registers and specialist hubs. All registers live in this layer as the single source of truth and appear inside each project filtered to that project's data and permissions.
- **Programs (optional)** — an optional grouping below the Portfolio and above the PMO; a project may also sit directly under the Portfolio when no Program is used.

Programs and Steering relations are explicit foreign keys, never free text:
`pmo_programme_projects.programme_id` references `pmo_programmes.id` and
`pmo_programme_projects.project_id` references `projects.id`, so a project
joins or leaves an optional Program by that link row alone and keeps its
`projects.id` and records; there is no `projects.program_id` column and no
second programs table. Steering: `steering_committees.parent_committee_id`
references `steering_committees.id`, `steering_committee_members.committee_id`
and `steering_submissions.committee_id` reference `steering_committees.id`,
`steering_submissions.parent_submission_id` references
`steering_submissions.id`, `steering_decisions.submission_id` references
`steering_submissions.id`, `steering_actions.decision_id` references
`steering_decisions.id`, and `steering_effects.action_id` references
`steering_actions.id`.
- **PMO** — below the Portfolio and optional Programs and above Delivery; provides governance and oversight, including stage gates and portfolio, Program, and project control.
- **Delivery layer (PMIS)** — projects, plans and tasks, sites, workflow approvals, documents, quality, and acceptance.
- **Asset Handover & Custody** — PAC, HOTO, DLP, and FAC with evidence and ownership, transferring delivered assets into operations on the same records.
- **Operations & Maintenance (O&M)** — NOC, faults, preventive, corrective, and emergency maintenance, SLA, warranty, and spares for delivered sites and assets, using the same registers and records; Decommission / Refresh proposals return to Portfolio Management and the Steering Committee.
- **Shared Data Platform** — registers, documents, assets, projects, custody, and audit beneath every layer, with identity and row-level permissions and settings.
- **Shared Intelligence** — AI and Ask, Report Center, dashboards, alerts, notifications, workflow and automation engines, Connect, mobile, licensing, and signed updates.

## Domain

The system covers the full telecom asset lifecycle:

- **Portfolio & governance** — Steering Committee, PMO oversight, optional
  Programs, demand, funding, prioritization, benefits, and risks.
- **Planning, design, and acquisition** — RF and detailed design, candidate
  evaluation, surveys, permits, and HSE.
- **Delivery & implementation** — civil works, telecom equipment, power and
  utilities, Optical Fiber, integration, and on-air readiness.
- **Commercial & supply** — procurement, contracts and contractors,
  warehouse, invoices, and finance.
- **Quality, acceptance, and handover** — quality checks, snags and
  rectification, readiness, and as-built records.
- **Operations & maintenance** — ongoing operation of delivered sites and
  assets, faults, preventive and corrective maintenance, and performance.
- **Dismantle & restoration** — controlled decommissioning and site
  restoration.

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
- **What-If scenarios**: save, compare, approve and apply a scenario.
- **Register centralization and UI/UX unification**: central field assignments, project isolation and register lifecycle, and the unified interface surfaces.
- **Identity and channels**: SSO/SCIM completion with Entra OIDC, SAML, SCIM test/verify and single logout; Slack unification; Push activation with VAPID generation, test send and subscription administration, plus mail API providers Resend, SendGrid and Mailgun.
- **Governance and coverage views**: Authority & Tolerance Matrix, PMO Command Center with proposal-only Copilot templates, Event Coverage Registry and Relationship & Trigger Impact View.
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
- **Spreadsheet editing on the sites grid**: copy a range of cells, paste from Excel and fill down; every cell saves through the one-cell edit with its validation. Switch in Settings > Screens > Tables (default on) and per screen in the Layout panel (EN/AR). Plan `pmis/docs/plans/2026-11-29-range-edit.md`.
- **System health page**: a read-only overview for System Admins in Settings > Data (health answer, mail queue, last run of each job, last deployment, open alerts). Plan `pmis/docs/plans/2026-11-29-system-health.md`.
- **Training mode banner**: a switch in Settings > Data that shows a Training mode banner on every screen (EN/AR). It changes nothing else. Plan `pmis/docs/plans/2026-11-29-training-mode.md`.
- **Inbox triage**: Done and Later buttons, grouping by record or kind, a bulk bar and keys (D, L, U, X, J, K) on the Inbox; J, K and X also work on Approvals and My Work rows; the keys, what Later snoozes to and the default grouping are set in Settings > Screens > Interface (EN/AR). Done is mark as read, Later is the existing snooze. Plan `pmis/docs/plans/2026-11-29-inbox-triage.md`.
- **Phone layout**: a bottom tab bar (My Work, Approvals, Inbox, Sites, More), pull down to refresh and the + shortcuts within thumb reach on phones; each is switched in Settings > Screens > Interface (EN/AR), all off by default. Layout only. Plan `pmis/docs/plans/2026-11-29-field-first.md`.
- **Configuration changes**: a read-only list in Settings > Data of every change to the settings (who, when, why) with the value before and after. Plan `pmis/docs/plans/2026-11-29-config-diff.md`.

## Complete system

The complete system is one governed record chain from strategic decision to
decommissioning. No layer copies another layer's records: each layer reads and
extends the same projects, sites, assets, contracts, documents, and registers
according to permission.

- **Governance** — Steering Committee decisions, Portfolio prioritization,
  optional Programs, PMO stage gates, benefits, risks, change control, and an
  authority matrix with independent maker-checker approval for sensitive
  asset, custody, contract, financial, and operational-state writes.
- **Delivery** — plans, tasks, sites, procurement, contractors, warehouse,
  quality, snags, readiness, as-built records, and acceptance. The contractor
  portal is isolated by company and project across web, mobile, attachments,
  QR access, finance, and AI surfaces.
- **Handover and custody** — PAC, HOTO, DLP, and FAC over one custody ledger,
  with batch handover decided per site and discipline, frozen evidence
  dossiers, retention control, and contractual ownership kept distinct from
  operational custody.
- **Operations and maintenance** — NOC events, faults, preventive, corrective
  and emergency maintenance, SLA response and resolution clocks, warranty,
  spares from the warehouse, readiness and hypercare, and Decommission /
  Refresh proposals returned to Portfolio and the Steering Committee.
- **Rent, permits, and safety** — rent obligations flow into operating cost
  through the existing contracts; expired mandatory permits hard-gate
  readiness and new planned work; permit-to-work and lockout/tagout prevent
  high-risk work from starting or closing unsafely, with audited emergency
  break-glass only.
- **Telemetry, OSS/NMS, and energy** — alarms and time-series readings are
  matched to the asset register (unmatched records wait in an unmapped queue),
  degradation is explained before a confirmed alert raises one work order,
  and meter, manual, and invoice energy and fuel records reconcile without
  double counting into operating cost and total cost of ownership.
- **Maintenance windows and change freeze** — approved windows link site,
  asset, ticket, and permit-to-work, check blast radius, block scheduled
  change during a freeze, and deduct approved maintenance time from uptime;
  emergency restoration proceeds only as a recorded, notified bypass.
- **Field and offline work** — QR check-in, inspections, notes, compressed
  photos, and ticket drafts work offline as drafts; sovereign acts such as
  PAC, FAC, custody transfer, retention release, financial approval, and
  lifting a lock are online-only, and a version conflict is preserved for
  human review instead of overwriting server data.
- **Dashboards and reporting** — one dashboard with governance, delivery,
  operations, finance, and executive perspectives over live readings; the
  Report Center is the reporting and intelligence center, including uptime,
  MTTR, MTBF, SLA, aging, total cost of ownership, and portfolio-to-asset
  value from existing sources, with no parallel ledger.
- **Audit pack and external portals** — internal, customer, and regulator
  audit packs are generated from existing records as PDF, spreadsheet, and
  CSV with a signed manifest and per-file hashes; prices, contacts, and
  internal data are hidden from external audiences by default, every export
  is audited, and share links expire. Customer and regulator portals are
  read-only and scoped to their own projects and sites.
- **Command palette and saved views** — Ctrl+K searches, navigates, and opens
  contextual forms only; it never writes directly. Saved views keep filters,
  columns, sort, and grouping per user and role under row-level security.
- **Integrations, activation only** — single sign-on (OIDC, SAML, LDAP),
  issue tracking, ERP, document libraries, chat, meetings, calls, messaging,
  maps, external monitoring, and key management (KMS/HSM) are completed in
  the product and switched on from the screen: enter the data or key, test
  the connection, activate, deactivate, or delete. Secrets are sealed and
  never displayed, payloads carry no secrets, and delivery retries with a
  dead-letter record instead of failing silently. No server setup and no
  extra code are needed after activation.
- **AI and Ask** — one governed engine behind its doors, reading only what
  the signed-in user may read, with citations, evaluation, cost ceilings, a
  kill switch, and human confirmation for every proposed write; AI can never
  execute a sovereign act.
- **Security and settings** — row-level security is forced in the database,
  every feature switch lives in the central settings registry and defaults
  off, switching a feature off hides its surface and stops its automation
  while preserving history read-only, and every change is audited.

## Modules and Records

Derived from the running system:

| Area | What it covers |
|---|---|
| Portfolio, Programs & PMO | Portfolio governance, optional Programs, and PMO oversight |
| Delivery & O&M | Project delivery (PMIS) and operations & maintenance (O&M) |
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

- `ARCHITECTURE.md` — the system map with diagrams, layers and data model.
- `pmis/docs/README.md` — index of every document folder, the API contract and the runbooks.
- `pmis/README.md` — what each folder of the application holds.
- `pmis/HANDOVER.md` — implementation guidance and reading order for implementers.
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
