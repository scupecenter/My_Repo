# Workspace: Handover to the implementation developer

> **ملخص بالعربي (الحالة في 2026-11-27):** النظام مبني على `main` حتى الهجرة 0380 (209 هجرة) والعقد 0.15.193 على السطر 4 من `contracts/openapi.yaml` (أعلى رقم في قائمة الإصدارات 0.15.225)؛ كل ما بُني مسجل في `CHANGELOG.md` (الأحدث في الأعلى) وهو المصدر الأول للحالة. قاعدة الموافقات مستويان فقط: L1 إدخال البيانات وL2 المراجع والمعتمد (قرار المالك 2026-11-01؛ الهجرات 0032 و0035 و0050 و0054؛ العقد 0.6.1). لا يُنشر شيء على الإنتاج إلا بإذن المالك.

Status on 2026-11-27: **the system is built far beyond the first phases. Read `CHANGELOG.md` first (newest entry on top): it is the record of what exists.** On `main` there are 209 migrations (the highest is `0380_invoices_relation`) and the API contract is 0.15.193 on line 4 of `contracts/openapi.yaml` (the Versions list inside it goes up to 0.15.225). Count again before you add a migration or a contract version: open pull requests claim numbers too. Sections below were written in P0 and P1; where they disagree with `CHANGELOG.md` or the code, the code and the CHANGELOG win.
The approval model is **two levels**: L1 Data Entry and L2 Data Reviewer & Approver (owner decision 2026-11-01, migrations 0032, 0035, 0050, 0054, contract 0.6.1). Any older text that says Entry, Review, Approve, or three levels, is out of date.
The owner decisions of 2026-10-31 are in `docs/plans/2026-10-31-dismantle-stream-views-documents.md`; they have been built since (see `CHANGELOG.md`).

## 1. Read in this order
1. `CLAUDE.md`: the binding rules and every owner decision. If code and this file disagree, this file wins until an ADR changes it.
2. `CHANGELOG.md`: why and when each rule changed, newest first. Add an entry with every PR.
3. `docs/adr/0001`–`0010`: the architecture decisions (stack, auth, authorization and RLS, workflow engine, templates, logs, configuration versioning, files, metadata, versioned workflows).
4. `docs/adr/P0-gate-report.md`: inconsistencies found, the security limits, and the **P1 breakdown** (§7, with order of work).
5. `docs/spec/`: the task catalogue (`task-catalogue.csv`, 69 tasks), the business rules (`rules.md`), the user stories with acceptance criteria (`stories-*.md`), the staff registry spec, and `open-questions.md`.
6. `docs/plans/`: agreed plans, newest decisions first. Start with `2026-10-31-dismantle-stream-views-documents.md`.
7. `docs/handover/db-gaps.md`: schema and SQL work that contract 0.2.5 and 0.2.6 need and the database does not have yet, as a checklist for database-engineer.

## 2. What exists

| Area | Path | State |
|---|---|---|
| Data model | `apps/api/prisma/schema.prisma` | Prisma schema (75 models at P0; the registers and matrix migrations 0016 to 0030 add more) |
| Migrations | `apps/api/prisma/migrations/0001`–`0023` | 0001 init to 0023 CW/TE/O&M views. Each mirrors a file in `db/sql/` where one exists; keep both copies identical. |
| Row-level security, identity writes | `db/sql/002`–`008` | Region RLS, config write checks, `idm_*` functions. Read ADR 0003 before touching them. |
| ERD, seed plan | `db/erd.md`, `db/seed-plan.md` | |
| Seeds | `db/seed/holidays-2026-2027.csv`, `db/seed/staff-registry.draft.csv` | Synthetic or tentative data. Real data comes from the owner later. |
| Master import mapping | `tools/master-import/mapping.csv` | 187 Master columns mapped to fields |
| API | `apps/api` | Built. Local sign-in (0010), approval engine (0015), Site Register streams (0016), SLA calendar and gates (0017, 0018), first four registers Procurement, GECOL, HLC and Permits & HSE (0019), Responsibility Matrix (0020), Dismantle register on the generic register framework (0021, rules 0022). |
| API contract | `contracts/openapi.yaml` | OpenAPI 3.1 **v0.4.9**. Amendments 0.2.1 to 0.2.6 are in `docs/adr/0011-contract-v0.2.md`; later ones are in `CHANGELOG.md`. **Contract first:** no endpoint without it. |
| Web app | `apps/web` | React app, wired to the real API for the matrix (changelog entry 42); the rest was built on MSW mocks generated from the contract. Run: `cd apps/web && npm install && npm run dev`. Tests: `npm test`, `npm run e2e`. Scripts in `apps/web/package.json`. |
| CI | `.github/workflows/ci.yml` | Four jobs: `api` (typecheck, lint, build, tests on PostgreSQL 16), `web` (typecheck, lint, unit tests, build, Playwright e2e), `contract` (Redocly lint of `openapi.yaml`), `installer` (bash syntax and shellcheck). Runs on pull requests to `main` and on pushes to `main`. |
| Installer | `tools/install/` | `install-ubuntu.sh` and `update.sh`, the Ubuntu installer scripts. |
| Capacity sizer | `tools/capacity-sizer/index.html` | Customer sizing tool, a single HTML page (Arabic, RTL). |
| Design | `design/tokens.*`, `design/GSDN_Workspace_Prototype_v2.html`, `design/screens/` | Clickable prototype, 120 Playwright checks passing |
| CW forms | `design/forms/` | DN, RN, PAC, FAC as HTML templates rendered to A4 PDF |
| Agents | `../.claude/agents/*.md`, `ORCHESTRATION.md` | 9 agents with their models and folders |
| Personal record templates | `docs/specs/personal-record-templates.md` | Save a record as a personal template and start a new record from a template or a previous one (migration 0741, contract 0.15.621) |
| References | `docs/reference/` | Blueprint v1.1, decisions D1–D88, the Master user manual, and the previous standalone dashboard (`legacy-dashboard/`, read-only, the KPI reference for P3) |
| Report Center, ready report library (step 1) | `apps/api/src/reports/`, `docs/plans/2026-11-28-report-center.md` | Nine ready reports read through the register read path (same grants and regions), with groups, totals, a chart series and an as-of stamp. Contract 0.15.598. The page, PDF engine, send and schedule, and Settings follow in the chain. |
| Report Center page (step 2) | `apps/web/src/pages/ReportCenter.tsx` (route `/reports/center`) | Pick a ready report, set period and grouping, view it as table, cards, groups with totals or chart, with the as-of stamp. Download (CSV, with the as-of line) and A4 print honour the export lock. Send by email, PDF engine, Settings follow. |
| PDF engine B (step 3) | `apps/api/src/pdf/`, `apps/api/src/reports/report-html.ts`, `tools/install/install-chromium.sh` | `PdfService.renderHtml(html, opts)`: the host's Chromium, headless, one file per run (no network, no script, 30 s limit, two at once). `POST /reports/:key/pdf` answers the report as A4 PDF under the export lock. Contract 0.15.599. Needs Chromium on the host (install script). |
| Report Center send and delivery log (step 4a) | `apps/api/src/reports/reports.service.ts`, `db/sql/812_report_deliveries.sql` (prisma 0813), `components/ReportSendDialog.tsx`, `components/ReportDeliveryLog.tsx` | Send a report to 1 to 20 system users: a snapshot of the run is saved with its as-of time, each recipient is logged, and one text mail (kind `report_ready`) with a link and no data is queued. The recipient opens the report under their own access. The log shows the sender's own sends (all for an admin with Settings view). Contract 0.15.601. Schedule, Settings and retention follow. |
| Report Center schedules (step 4b) | `apps/api/src/reports/report-schedules.service.ts`, `db/sql/814_report_schedules.sql` (prisma 0815), `components/ReportSchedulePanel.tsx`, `components/RecipientPicker.tsx` | Schedule a report to system users daily, weekly or monthly. The hourly job runs it as its owner through the send path, only while the unattended switch (Settings > Data > Exports) is ON and export is not locked. Each run is in the delivery log with its snapshot. Removing hides the schedule. |
| Report Center settings (step 5) | `db/sql/816_report_settings.sql` (prisma 0817), `apps/api/src/reports/reports.service.ts`, `pages/settings/ReportsSettings.tsx` (Settings > Data > Reports) | Setting `reports.config`: workspace logo and header line in the report header and PDF, formats (csv, pdf, email) per role (narrows only), row limit 100 to 5000, hidden reports (hide, never delete), delivery log retention days (older rows kept). System Admin or all-regions settings delegate, reason, If-Match, audited `reports_config_update`. Defaults keep today's behaviour. |
| Report Center contractor ranking (step 6) | `apps/api/src/reports/reports.service.ts` (`rankingRun`), `report-catalogue.ts` | The first ready report: companies ranked by the score engine (K5), one column per factor with its weight, the bounded manual adjustment and the band as grouping. Same numbers as the Companies ranking and the dashboard scorecard; computed on read with an as-of stamp. View, download, print, PDF, send and schedule work as for any ready report. Needs the contractors view. |
| Report Center to company contacts (step 7) | `apps/api/src/reports/reports.service.ts` (`sendToContacts`), `db/sql/853_report_company_contacts.sql` (prisma 0854), `apps/web/src/components/CompanyContactsPicker.tsx` | A text notice (report name, as-of time, note; no figures, no file, no link) to the saved contacts of a company, by hand or from a schedule. Behind a switch in Settings > Data > Reports that is OFF by default: while OFF the send is refused by the database and a schedule records "skipped". A System Admin turns it on with a reason (audited). Logged in the delivery log. |

**Not verified in this refresh:** the number of operations in the contract, the current model count, and the state of every web screen. Check them in the code before quoting them. No server URL is recorded here: ask the owner or IT for the deployment address.

## 3. How to run what exists
- **Developer setup (one command):** `bash pmis/tools/dev-setup.sh` starts PostgreSQL 16 with the CI test password, runs `npm ci` for api and web, and installs the scan tools. The same text can be pasted into the cloud environment's Setup script.
- **Database:**
  ```
  createdb pmis_dev
  for d in apps/api/prisma/migrations/0*/; do psql -v ON_ERROR_STOP=1 pmis_dev -f "$d/migration.sql"; done
  ```
  Or run `npx prisma migrate deploy` from `apps/api`.
- **Prototype:**
  ```
  cd design/src
  python3 ar.py && python3 build.py
  npm i -D playwright   # if not installed
  node tests/test.js
  ```
  Open `design/GSDN_Workspace_Prototype_v2.html` in a browser. Demo login ID `1001`.
- **Forms:**
  ```
  cd design/forms
  npm install
  npm run render
  ```
  Output goes to `out/`.

## 4. Must-know rules for P1
- **Sign-in:**
  - M365 (Entra ID) only, using a backend-for-frontend session (ADR 0002).
  - One identifier box (email, employee ID or phone), resolved in the staff registry and passed to Microsoft as `login_hint` (ADR 0002 §9b). The response must not reveal whether a user exists.
  - Local passwords are **deferred** (§10).
- **Authorization:** effective permission is the union of assignments, **each limited to its own regions and modules** (B3). Today the database uses one region union per user. Per-module region sets plus the signed session context (ADR 0003 §3 and §6) are the first P1 security items.
- **Workflow engine:**
  - Level 1 (Data Entry) then level 2 (Reviewer & Approver), with auto-skip, self-approval (B5), and rejection back to level 1, or back to the person who actually acted (B6).
  - Level path snapshotted at first submission (B7). No-holder tasks go to admins (B10).
  - Reassignment by the lead never resets or pauses the SLA (B12b).
- **Everything configurable is versioned and audited:** SLA, weights, workflow versions, fields, documents, templates, holidays. The structural freeze during the pilot and parallel run (B9).
- **Audit log:** append-only, enforced in the database. Read access per B4.
- **Deactivated or deleted users (B14):** open tasks stay on the person with a "deactivated" badge; the Team Lead is alerted at once and uses keep, reassign or act on behalf (B12b). A level with no eligible active holder goes to the System Admins' inbox as "no holder" (B10). The SLA never pauses or resets. A deleted account can be restored unless its employee ID or email now belongs to another account.
- **Notification policy:** a matrix of notification type × role/group × channel, with thresholds in allowed ranges. Mandatory types (audit integrity failure, retention reduced) cannot be turned off; security and system types go to System Admins only.
- **Company contacts and documents (0745):** a company is a row of `external_parties`. Contacts (one primary) and documents or certificates with expiry hang on it; types and the company types each is required for (empty until set) are in Settings > Contractors. Expired, expiring and missing documents show as a chip and a once-per-stage daily alert to the contractor alert roles. Nothing is blocked and nothing is deleted. Reference: `docs/reference/relations-map.md`.
- **Notice for modules with registers and no permission grants (0702):** the daily job notifies System Admins once per module; read and notify only, no grant is created. Spec: `docs/plans/specs/l8-no-grants-notice.md`.
- **Security log:** separate from the Audit Log and the System Log, readable by System Admins or the `view_security_log` grant, and every read is audited. An identifier typed at sign-in that matches nobody is never stored as typed: only a masked keyed hash is kept.
- **Log integrity:** the Audit Log and the security log are append-only hash chains; an admin check verifies each chain and lists any break.
- **Online now:** admins see active sessions (status, last activity, current screen) and can end a user's sessions with a reason and step-up MFA. Background polling never extends the idle timeout.
- **Log retention:** System Log and security log minimums are 90 and 365 days; reducing one needs a reason and step-up and raises a mandatory alert. The Audit Log stays 10 years and is not settable.
- **Typed confirmation:** type the target's code or name, in addition to step-up MFA, to lift the structural freeze, publish a workflow version, or dismantle.
- **No self-grant:** nobody can grant rights to themselves, by a delegation to a role or group they belong to, or by copying assignments to themselves (only a System Admin acting without delegation may do so).
- **Synthetic data only** until the owner releases real data. Never commit secrets.

## 5. Needs people, not code
| Item | Who | Blocks |
|---|---|---|
| Entra app registration: redirect URIs `/api/v1/auth/callback` and `/api/v1/auth/step-up/callback`, scopes `openid profile email`; deliver tenant ID, client ID, client secret | M365 admin (IT) | Real sign-in. Develop against a mock IdP until then. |
| Internal server, domain, TLS, backups (RPO 15 min, RTO 4 h) | IT | Deployment |
| Confirm the religious holiday dates and the number of Eid days | Owner or System Admin | Exact SLA before the pilot |
| Real staff registry and real Master data | Owner | Pilot (Tripoli) |
| Gate approvals and user acceptance testing | Owner | Each phase gate |

## 6. Working agreement
- Small PRs with tests and a short note. Update `CHANGELOG.md` in every PR.
- Each agent writes only in its own folders (`ORCHESTRATION.md`).
- Unknown business rule → add it to `docs/spec/open-questions.md` and use a configurable default. Never invent one.

## 7. Next

There is no fixed list here any more. Open work is in the open pull requests and in the `open` (مفتوح) lines of the newest `CHANGELOG.md` entries. Still planned for a later phase: the CPE / end-user installation module and the mobile app.
- Company score (K5, 0820): computed on read, nothing typed. `GET /reports/company-score`, `GET /companies/{id}/score`, `GET/PUT /settings/company-score` (weights, bound, delay ceiling, start grace, cost ceiling), `POST /companies/{id}/score/adjustment` (bounded, reason). Factors: SLA tasks (schedule, delays), penalty rate and PO value (cost of delay), access permit to first start (responsiveness), plus the contractor performance numbers. Spec: `docs/plans/specs/k5-company-score-engine.md`.

- 2026-11-28 (A2, migration 0780, contract 0.15.780): the Risks register shows a derived risk score (probability x impact) and level (bands of the dashboard risk matrix), computed on read, read-only. Source: `registers.service.ts` `withRiskScore`.
