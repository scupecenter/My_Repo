# Workspace: Handover to the implementation developer

> **ملخص بالعربي (الحالة في 2026-11-28):** النظام مبني على `main` حتى الهجرة 0780 (308 مجلد هجرة) والعقد 0.15.155 على السطر 4 من `contracts/openapi.yaml` (أعلى رقم في قائمة الإصدارات 0.15.780)؛ كل ما بُني مسجل في `CHANGELOG.md` (الأحدث في الأعلى) وهو المصدر الأول للحالة. قاعدة الموافقات مستويان فقط: L1 إدخال البيانات وL2 المراجع والمعتمد (قرار المالك 2026-11-01؛ الهجرات 0032 و0035 و0050 و0054؛ العقد 0.6.1). لا يُنشر شيء على الإنتاج إلا بإذن المالك.

Status on 2026-11-28: **the system is built far beyond the first phases. Read `CHANGELOG.md` first (newest entry on top): it is the record of what exists.** On `main` there are 300 migration folders (the highest is `0713_register_link_catalogue`) and the API contract is 0.15.155 on line 4 of `contracts/openapi.yaml` (the Versions list inside it goes up to 0.15.586; contract pull requests add a history line and leave line 4 alone). The system map and the current counts are in the root `ARCHITECTURE.md` (section 8); the document index is `docs/README.md`. Count again before you add a migration or a contract version: open pull requests claim numbers too. Sections below were written in P0 and P1; where they disagree with `CHANGELOG.md` or the code, the code and the CHANGELOG win.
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
| Data model | `apps/api/prisma/schema.prisma` | Prisma schema (141 models and 34 enums on 2026-11-28) |
| Migrations | `apps/api/prisma/migrations/0001`–`0023` | 0001 init to 0023 CW/TE/O&M views. Each mirrors a file in `db/sql/` where one exists; keep both copies identical. |
| Row-level security, identity writes | `db/sql/002`–`008` | Region RLS, config write checks, `idm_*` functions. Read ADR 0003 before touching them. |
| ERD, seed plan | `db/erd.md`, `db/seed-plan.md` | |
| Seeds | `db/seed/holidays-2026-2027.csv`, `db/seed/staff-registry.draft.csv` | Synthetic or tentative data. Real data comes from the owner later. |
| Master import mapping | `tools/master-import/mapping.csv` | 187 Master columns mapped to fields |
| API | `apps/api` | Built. Local sign-in (0010), approval engine (0015), Site Register streams (0016), SLA calendar and gates (0017, 0018), first four registers Procurement, GECOL, HLC and Permits & HSE (0019), Responsibility Matrix (0020), Dismantle register on the generic register framework (0021, rules 0022). |
| API contract | `contracts/openapi.yaml` | OpenAPI 3.1 **v0.4.9**. Amendments 0.2.1 to 0.2.6 are in `docs/adr/0011-contract-v0.2.md`; later ones are in `CHANGELOG.md`. **Contract first:** no endpoint without it. |
| Web app | `apps/web` | React app, wired to the real API for the matrix (changelog entry 42); the rest was built on MSW mocks generated from the contract. Run: `cd apps/web && npm install && npm run dev`. Tests: `npm test`, `npm run e2e`. Scripts in `apps/web/package.json`. |
| Login card display | `docs/plans/2026-11-28-login-card.md` | Render-only admin settings; authentication untouched. |
| CI | `.github/workflows/ci.yml` | Four jobs: `api` (typecheck, lint, build, tests on PostgreSQL 16), `web` (typecheck, lint, unit tests, build, Playwright e2e), `contract` (Redocly lint of `openapi.yaml`), `installer` (bash syntax and shellcheck). Runs on pull requests to `main` and on pushes to `main`. |
| Dashboard keyboard and still page | `apps/web/src/lib/dashKeys.ts`, `api/dashKeyboard.ts`, `pages/settings/DashKeyboardSettings.tsx`; `db/sql/1075_dash_keyboard.sql` | `useDashCardKeys` (J / K over `section.card[aria-label]` inside `page-dashboard`, not while typing) and `useDashStill` (sets `html[data-motion=reduced]` only while the page is open and only if it was not set). `motionReduced()` now also reads that attribute, so charts follow. ui.features section `dash_keyboard` (`card_keys`, `still`, both false). |
| Dashboard Compare with, one period | `apps/web/src/pages/Dashboard.tsx` (`cmpChip`), `api/dashCompareAll.ts`, `pages/settings/DashCompareAllSettings.tsx`; `db/sql/1074_dash_compare_all.sql` | One `cmp` URL value drives every chip; the earlier view is the one read already for N-066 (`useDashboard` with the earlier `ref_date`). ui.features section `dash_compare_all` (`all_cards`, `remember`, both false). The remembered period is kept per user id in the browser (`dash.compare.<user>`). |
| Dashboard default filter | `apps/web/src/pages/dashboardDefaultFilter.tsx`, `api/dashDefaultFilter.ts`, `pages/settings/DashDefaultFilterSettings.tsx`; `db/sql/1073_dash_default_filter.sql` | The default is kept per user id in the browser (`dash.defaultFilter.<user>`), only for the filter keys (`region_id`, `cluster_code`, `scenario`, `project_phase`, `stream`, `view`, `adv`); applied once when the URL has no filter. ui.features section `dash_default_filter` (`enabled` false, `banner` true). Never changes what the server returns. |
| Dashboard empty state | `apps/web/src/lib/dashFormat.ts` (`na()`), `api/dashEmptyState.ts`, `pages/settings/DashEmptyStateSettings.tsx`; `db/sql/1072_dash_empty_state.sql` | Every dash placeholder of the dashboard files is `na()`; ui.features section `dash_empty_state` (`na_label`, `empty_actions`, both false). `Kpi` mutes a not-available figure and gives it a hint. |
| Dashboard number format | `apps/web/src/lib/dashFormat.ts`, `api/dashNumberFormat.ts`, `pages/settings/DashNumberFormatSettings.tsx`; `db/sql/1071_dash_number_format.sql` | `fmtNum` / `fmtPct` behind `dashboardBits.num` / `pct`; the Dashboard sets the format from ui.features section `dash_number_format` (`grouping` true, `arabic_digits` false). Replaces the ad-hoc `toFixed` and `Intl.NumberFormat` calls of the dashboard files. |
| Installer | `tools/install/` | `install-ubuntu.sh` and `update.sh`, the Ubuntu installer scripts. |
| Capacity sizer | `tools/capacity-sizer/index.html` | Customer sizing tool, a single HTML page (Arabic, RTL). |
| Anomaly alerts | `db/sql/800_anomaly_alerts.sql`, `docs/spec/anomaly-alerts.md` | Three kinds of the generic alert rules (region progress drop, stuck site, contractor rejection spike), notifications only. Built with migration 0801. |
| Display extras | `apps/web/src/lib/uiExtras.ts`, `components/DisplayExtrasCard.tsx` | Per-device switches for small display features; plan `docs/plans/2026-11-28-display-extras.md`, customer text `docs/customer/display-extras.md`. |
| Login card display | `docs/plans/2026-11-28-login-card.md` | Render-only admin settings; authentication untouched. |
| Login screen | `docs/plans/2026-11-29-login-screen.md` | Layout, panel, background images, frozen notice, preview; authentication untouched. |
| Design | `design/tokens.*`, `design/GSDN_Workspace_Prototype_v2.html`, `design/screens/` | Clickable prototype, 120 Playwright checks passing |
| Map pin clustering | `apps/web/src/lib/tileMapCluster.ts`, `docs/spec/dashboard-map-clusters.md` | Pins group into counted clusters below zoom 12 on the tile map, with a colour legend. Browser only, no migration. |
| Treemap and funnel cards | `db/sql/801_dash_treemap_funnel.sql`, `apps/web/src/pages/dashboardCharts.tsx`, `docs/spec/dashboard-treemap-funnel.md` | Two dashboard cards (sites by region and status; pipeline funnel) from the numbers the dashboard already returns. Built with migration 0802. |
| Sparklines | `apps/api/src/dashboard/dashboard-sparklines.service.ts`, `apps/web/src/pages/dashboardSpark.tsx`, `docs/spec/dashboard-sparklines.md` | `GET /dashboard/sparklines`: last 12 weekly progress points, project and per region, drawn next to the progress numbers. No migration. |
| Activity heat calendar | `apps/api/src/dashboard/dashboard-activity.service.ts`, `db/sql/802_dash_activity_calendar.sql`, `docs/spec/dashboard-activity-calendar.md` | `GET /dashboard/activity-calendar`: deliveries, approvals and issues per day, 12 months, region and permission scoped. Built with migration 0803. |
| CW forms | `design/forms/` | DN, RN, PAC, FAC as HTML templates rendered to A4 PDF |
| Agents | `../.claude/agents/*.md`, `ORCHESTRATION.md` | 9 agents with their models and folders |
| Personal coloured labels | `docs/specs/personal-labels.md` | Coloured labels on records and sites, personal, with filter and group (migration 0740, contract 0.15.620) |
| Context menu | `docs/specs/standard-context-menu.md` | Right-click or Shift+F10 menu on rows, cards, Gantt rows and document rows; actions come from the row's own enabled controls |
| Card swipe | `docs/specs/card-swipe.md` | Swipe gestures on board cards on phones, with a switch in Motion settings (`pmis.swipe`, per browser) |
| On-Air celebration | `docs/specs/onair-celebration.md` | A short celebration when the open site reaches On-Air; switch in Motion settings (`pmis.celebrate`, per browser), respects reduced motion |
| Merge duplicate sites | `db/sql/822_merge_sites.sql`, `apps/web/src/pages/settings/SiteMerge.tsx`, spec `docs/plans/specs/extra-6-merge-sites.md` | Settings > Data > Imports: preview, then merge a duplicate site into the one that stays (records, tasks, document slots and baselines move; a clash is settled per row, default the row with progress; duplicate hidden, audited) |
| People availability chip | `docs/specs/people-availability.md` | A chip "Away: kind" on people chips from the absences list, with a switch in Records settings (`pmis.availability`, per browser) |
| Permission profile grid helpers | `docs/specs/profile-grid-helpers.md` | Search, row and column select, start from another profile, a not-saved difference line and a used-by count in the profile editor; same save body |
| Preview before a profile change | `docs/specs/profile-edit-preview.md` | A profile used by assignments shows the added and removed grants and asks for a tick before the save; one per-browser switch in Settings > Screens > Records |
| Role list meaning column | `docs/specs/role-list-meaning.md` | A Meaning column on the Roles list from the role descriptions, with a switch in Records settings (`pmis.roleMeaning`, per browser) |
| Role dialog in tabs | `docs/specs/role-dialog-tabs.md` | The role dialog split into Basics, Defaults and (System Admin, existing role) Dashboard and audit; layout only, same fields and save body |
| Personal record templates | `docs/specs/personal-record-templates.md` | Save a record as a personal template and start a new record from a template or a previous one (migration 0741, contract 0.15.621) |
| Comment threads | `docs/plans/2026-11-29-comment-threads.md` | Replies under a comment and comments about one field of a record, a Settings switch, default on (migration 0833, contract 0.15.833) |
| Range copy, paste and fill-down | `docs/plans/2026-11-29-range-edit.md` | Spreadsheet editing of a range on the Site Master grid, a Display option, default on (migration 0832, contract 0.15.832) |
| Find and replace | `docs/specs/n058-find-replace.md` | Selection bar of a register list: preview, apply and undo on one text field (web only) |
| Roadmap and dependency network | `docs/specs/c091-c092-roadmap-network.md` | Read only roadmap lanes in Settings > Sequence; Network layout on the site timeline (web only) |
| Meeting actions linked to issue or risk (F3) | `docs/specs/f3-meeting-action-links.md` | Migration 0883: action items get issue and risk links like the task link; read-only follow-up function. |
| Arabic key guard (N-117) | `apps/web/src/i18n/arOrphans.test.ts` | CI test: an Arabic key with no English key fails; the Arabic plural forms (_zero, _two, _few, _many) are ignored. Nothing is deleted. |
| Site relations map | `docs/specs/l8-site-relations-map.md` | Read-only map of the declared links of a site with linked and broken counts (migration 0859, contract 0.15.859) |
| References | `docs/reference/` | Blueprint v1.1, decisions D1–D88, the Master user manual, and the previous standalone dashboard (`legacy-dashboard/`, read-only, the KPI reference for P3) |
| Dashboard share links | `docs/reference/dashboard-share.md`, migration `0561` | Revocable read-only envelopes of the dashboard query in the Telecom Site Delivery Workspace; the opener sees their own role and region data; create, open, refuse and revoke are audited. |
| Register gallery view (V9) | `apps/web`, `docs/plans/2026-11-27-layout-panel.md` | A flat card grid on every register, one card per filtered record (site code, title, up to three fields, state, region, record type, locked badge); read only, the card opens its record per V5. No migration; view-only, no data links. |
| Board card size (V6) | `apps/web` Layout panel, `docs/plans/2026-11-27-layout-panel.md` | Personal card size (compact/comfortable/large) for the board views, stored in the table display prefs; saved views carry it. No migration; view-only, no data links. |
| Daily digest (item 12) | `apps/api/src/jobs`, `db/sql/713_daily_digest_notify.sql`, `docs/plans/2026-11-28-daily-digest.md` | One in-app notification per person per day at the policy digest hour: what landed for them in the last 24 hours (mentions, assignments, approval notices, the rest) plus the items with the ball in their court. Idempotent per person per day; mailed only when an admin lists the kind `daily_digest`, then the existing quiet-hours mail decision applies. Migration 0714. |
| Progress engine | `docs/spec/rules.md` §6, `db/sql/592_site_complexity_weighting.sql` | Project Status figures with the derived site-complexity weighting (owner decision 2026-11-28; contract 0.15.824, migration 0593; kill switch `dashboard.site_complexity_weighting`) |
| Register timeline view (V3) | `apps/web`, `lib/timeline`, `docs/plans/2026-11-27-layout-panel.md` | The Site Master timeline generalized to every date-bearing register: one row per filtered record, one marker per chosen date field, today line; read only, the row opens its record. No migration; view-only, no data links. |
| Printable site sheet (item 13) | `apps/web`, `docs/plans/2026-11-28-site-sheet.md` | A "Print sheet" action on the site page prints a one-page site sheet EN/AR: identity, status, key dates, the people responsible and the open-work counts, read from the page's own loaded data. No migration, no contract change; a print-only stylesheet hides the app chrome. |
| Per-user home screen (N-082) | `apps/web/src/lib/homePref.ts`, `apps/web/src/components/Home.tsx`, `apps/web/src/pages/settings/HomeScreenCard.tsx` | Settings > Screens > Interface: each person picks the page opened after sign-in from the screens in their own menu. Kept in the person's own draft store (`form.viewpref.home-screen`, like where a record opens); no migration, no endpoint. A screen the person cannot open falls back to the role default. |
| System health page | `docs/plans/2026-11-29-system-health.md` | Read-only admin overview built from existing endpoints; no migration. |
| Training mode banner | `docs/plans/2026-11-29-training-mode.md` | Banner only (confirmed by the owner, 2026-11-29): clear full-width strip, top-bar pill, live-system wording, admin link to the switch; no data, mail or permission change. |
| Configuration changes (config diff) | `docs/plans/2026-11-29-config-diff.md` | Read-only diff of setting changes from the audit log; no migration. |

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
- **Ctrl+Z on registers (web only):** Ctrl+Z (Cmd+Z on Mac) runs the same 8-second undo as the Undo button for the last saved inline edit or board card drag. No redo.
- **Locks for the Daily Plan (0566):** a plan, a row or a column can be locked with the same `entity_locks` model as the Warehouse (0565); the plan write doors and the template import check the lock. Plan: `docs/plans/hardening-dailyplan-locks.md`.
- **Dashboard cards for invoices, pending warehouse movements and stale open risks and issues (0703):** read only counts and ages, shown or hidden and ordered per tab in Settings > Dashboard. Spec: `docs/plans/specs/l4-dashboard-cards.md`.
- **Register drawer Activity tab, bulk set a field, export selected (web only):** one newest-first list of comments, workflow steps and field changes; bulk set uses the normal edit path per record (locks and field rules apply, refused ones are listed); export selected downloads a CSV of the picked rows.
- **`date_approaching` alert kind (0700):** a third kind of alert rule (register, date field, days before); the daily run notifies once per record and date. Spec: `docs/plans/specs/l5-date-approaching.md`.
- **Locks for Warehouse items and movements (0565):** `entity_locks` and `entity_column_locks` lock an item, a movement or a column with a reason; same administer right, audit and step-up as register locks; System Admins are exempt. Deleting an item now hides it (`is_active` false, audited), nothing is deleted. Plan: `docs/plans/hardening-warehouse-locks.md`.
- **Notice for modules with registers and no permission grants (0702):** the daily job notifies System Admins once per module; read and notify only, no grant is created. Spec: `docs/plans/specs/l8-no-grants-notice.md`.
- **Company contacts and documents (0745):** a company is a row of `external_parties`. Contacts (one primary) and documents or certificates with expiry hang on it; types and the company types each is required for (empty until set) are in Settings > Contractors. Expired, expiring and missing documents show as a chip and a once-per-stage daily alert to the contractor alert roles. Nothing is blocked and nothing is deleted. Reference: `docs/reference/relations-map.md`.
- **Security log:** separate from the Audit Log and the System Log, readable by System Admins or the `view_security_log` grant, and every read is audited. An identifier typed at sign-in that matches nobody is never stored as typed: only a masked keyed hash is kept.
- **Log integrity:** the Audit Log and the security log are append-only hash chains; an admin check verifies each chain and lists any break.
- **Online now:** admins see active sessions (status, last activity, current screen) and can end a user's sessions with a reason and step-up MFA. Background polling never extends the idle timeout.
- **SLA breach notice (0672):** a rule of kind `sla_breach` in Settings > Alerts > Rules notifies the chosen audience once a week per contractor or supplier with snags past their target date. In-app first; the existing `alert_rule` mail kind makes it channel-ready. No amounts.
- **Log retention:** System Log and security log minimums are 90 and 365 days; reducing one needs a reason and step-up and raises a mandatory alert. The Audit Log stays 10 years and is not settable.
- **Typed confirmation:** type the target's code or name, in addition to step-up MFA, to lift the structural freeze, publish a workflow version, or dismantle.
- **No self-grant:** nobody can grant rights to themselves, by a delegation to a role or group they belong to, or by copying assignments to themselves (only a System Admin acting without delegation may do so).
- **Synthetic data only** until the owner releases real data. Never commit secrets.

## 5. Needs people, not code
| Item | Who | Blocks |
|---|---|---|
| Entra app registration: redirect URIs `/api/v1/auth/callback` and `/api/v1/auth/step-up/callback`, scopes `openid profile email`; deliver tenant ID, client ID, client secret | M365 admin (IT) | Real sign-in. Develop against a mock IdP until then. |
| Internal server, domain, TLS, backups (RPO 15 min, RTO 4 h) | IT | Deployment |
| How access works and why not | `docs/specs/access-guide.md` | A closed panel on Assignments with a four-step diagram and a read-only explainer that names the first thing stopping a person from seeing a module |
| Confirm the religious holiday dates and the number of Eid days | Owner or System Admin | Exact SLA before the pilot |
| Real staff registry and real Master data | Owner | Pilot (Tripoli) |
| Gate approvals and user acceptance testing | Owner | Each phase gate |

- **Company contacts and documents (0745):** a company is a row of `external_parties`. Contacts (one primary) and documents or certificates with expiry hang on it; types and the company types each is required for (empty until set) are in Settings > Contractors. Expired, expiring and missing documents show as a chip and a once-per-stage daily alert to the contractor alert roles. Nothing is blocked and nothing is deleted. Reference: `docs/reference/relations-map.md`.
## 6. Working agreement
- **Task source rules (0770):** Settings > Registers lists and edits which register record gives a task its date (the Q43 rows of `register_task_sources`), with an optional field condition such as Order Status is Delivered. Only an open task is linked or completed, an approved task is never reopened or re-dated, and nothing new fires until the owner adds a rule. Spec: `docs/plans/specs/auto-4-task-source-rules.md`.
- Small PRs with tests and a short note. Update `CHANGELOG.md` in every PR.
- **Duplicate record on registers (web only):** opens the new-record form filled from an existing record (row menu, bulk bar, drawer). Nothing is saved until the person saves; server-owned fields, files and child rows are not copied.
- Each agent writes only in its own folders (`ORCHESTRATION.md`).
- **Company onboarding and templates (0746):** the checklist items and the company types they apply to (empty until set) are in Settings > Contractors; each company has one status per item (not started, in progress, approved with approver and date). The Onboarding tab of the Companies page (`/companies?tab=onboarding`) changes one item for many companies at once. Three company templates (contacts, documents, checklist) use the shared template mechanism: blank, filled for all or for the picked companies, uploaded on the Companies page.
- Unknown business rule → add it to `docs/spec/open-questions.md` and use a configurable default. Never invent one.

## 7. Next
| Quick-create (+) opens directly when one entry is allowed (N-119) | `apps/web/src/components/Shell.tsx` | The + of the top bar shows no menu when this person may start only one thing: it opens that page. Two or more entries keep the menu. No setting, no migration. |

| What's new and short guide | `apps/web/src/content/whatsNew.ts`, `pages/WhatsNew.tsx`, `pages/Guide.tsx`, spec `docs/plans/specs/gap-6-whats-new-and-guide.md` | User menu screens `/whats-new` and `/guide` (EN/AR); a feature adds its own note |
- 2026-11-29 (data intake DI-2, migration 0931, contract 0.15.931): the match engine. `data_match(kind, text)` scores every candidate 0 to 100 (code 100, alias 98, same name 95, similar up to 90) and labels the answer match, review or none; it only labels, nothing is linked. Thresholds are the setting `imports.match` (auto 90, review 60, gap 10) in Settings > Imports, with a box to try names (`POST /settings/imports/match/test`, same right as the aliases). The engine is not granted to the application role. Test: `data-match.test.ts`.
- 2026-11-29 (data intake DI-1, migration 0930, contract 0.15.930): one normaliser (`alias_norm`, built on `search_norm`) and one alias table (`entity_aliases`) for the names that mean a site, a contractor or a person, on the existing `/import-aliases` endpoint and the Template mapping screen (three more tabs). Same right as the region and role aliases (templates edit for all regions, a reason, audited); an alias is never a grant and is switched off, never deleted. `entity_alias_resolve(kind, text)` is what the next matching steps (DI-2 on) call. Test: `entity-aliases.test.ts`.
- 2026-11-29 (N-077, no migration, contract 0.15.812): the Risks register has a Matrix view (probability by impact grid); dragging a risk to another cell re-rates it through the normal record edit, with undo. Source: `RegisterRiskMatrix.tsx`.
| Global search coverage | `apps/api/src/search/search.service.ts`, spec `docs/plans/specs/gap-2-search-coverage.md` | Ctrl+K groups for risks, issues, invoices and linked records (through Register links); hits open the record |
There is no fixed list here any more. Open work is in the open pull requests and in the `open` (مفتوح) lines of the newest `CHANGELOG.md` entries. Still planned for a later phase: the CPE / end-user installation module and the mobile app.

- 2026-11-28 (B2, no migration, contract 0.15.783): a duplicate PR / PO number is warned, never refused. Procurement (PR No., PO / WO No.) and GECOL (PR No.) records carry the warning `duplicate_number` when another current record of the same register that the caller may see holds the number; `GET /registers/{key}/duplicate-check` answers while typing. Source: `registers.service.ts` `attachDuplicateWarnings`, `duplicate-numbers.ts`.
- 2026-11-29 (N-036): adaptive table column minimum width plus a guard test for physical left/right classes. Spec `docs/spec/table-adaptive-columns.md`.
- 2026-11-29 (N-069): skip-to-content link and route announcer in the shell. Spec `docs/spec/a11y-skip-link.md`.
- 2026-11-29 (N-071): row key set (Enter, X, E, N, Space) and hover/Space peek card on every grid row. Spec `docs/spec/row-keys-peek.md`.
- Access requests (N-045 option B, migration 0873, contract 0.15.873): the locked-area state writes a request (`POST /access-requests`, one open per person and page, in-app notice to the System Admins). Profiles shows the open ones; Approve adds View to a chosen profile through the existing profile PUT (step-up, reason, audit) and then records the decision (`POST /access-requests/{id}/decision`); Decline only records it. Notice texts: setting `access_request.texts` (title, body, granted, declined), defaults built in; no Settings screen for it yet. No permission evaluation change.
- Changelog fragments (N-027): a PR may add one file in `docs/changelog-fragments` instead of editing `CHANGELOG.md`; `node tools/assemble-changelog.mjs` prints them for the owner to join. Nothing is written by the script.
- Notification channels (N-063, first part, no migration): Settings > Alerts > Outbound lists WhatsApp, SMS and Telegram as routes through a webhook destination to the owner's own gateway; no provider key in the app. Direct delivery waits for the owner's provider choice and a migration. Quiet hours and snooze already exist (migration 0583).
- 2026-11-29 (N-083): multi-column sort, arrow-key row move and pinned rows on the Site Master grid. Spec `docs/spec/table-multisort-pin.md`.
- 2026-11-29 (relations item 1, no migration, contract 0.15.904): a Related records panel on Site, Company and Task, and a Related button on snag, document and warehouse item rows (`GET /entities/{kind}/{id}/related`, kinds site, company, task, snag, document, warehouse_item) reads the foreign keys that already exist, with the view right and regions of each group's own module. Source: `relations/entity-related.service.ts`, `EntityRelated.tsx`, spec `docs/plans/specs/entity-related.md`.
- Company score (K5, 0878): computed on read, nothing typed. `GET /reports/company-score`, `GET /companies/{id}/score`, `GET/PUT /settings/company-score` (weights, adjustment cap 5, 10, 20 or no limit, default 10, delay ceiling, start grace, cost ceiling), `POST /companies/{id}/score/adjustment` (bounded, reason). Factors: SLA tasks (schedule, delays), penalty rate and PO value (cost of delay), access permit to first start (responsiveness), plus the contractor performance numbers. Spec: `docs/plans/specs/k5-company-score-engine.md`.
- 2026-11-29 (N-089): related-record filter fields (sites), recent filters and view folders. Spec `docs/spec/filters-related-folders.md`.
- 2026-11-28 (A5, no migration, contract 0.15.781): the task drawer shows today as the default actual date (editable, prominent) when a submittable task has none; Submit saves the date, then submits. Source: `TaskDrawer.tsx` `submitNow`.
- 2026-11-29 (LS-1 item 1, migration 1082, contract 0.15.1082): Links for deliverables, tools and equipment, daily plan and risks. Optional fields and `register_links` rows, same site where the target is site-scoped, enforce off. Source: `1082_contractor_links`, spec `docs/plans/specs/contractor-links.md`.
- 2026-11-29 (N-121, no migration, no API): `WideTable` and `DocumentsGrid` take their row padding from the shared `rowPad(density)` of `TableKit`, so compact, normal and comfortable mean the same on every table. Spec `docs/spec/table-shared-rowpad.md`.
- 2026-11-29 (decision 4, migration 1083, contract 0.15.929): new alert kind `link_empty` (empty-link reminder, weekly per declared link) in the existing alert rules screen. Source: `1083_alert_link_empty`, spec `docs/plans/specs/alert-link-empty.md`.
- 2026-11-29 (decision 4, migration 1086, contract 0.15.930): alert kinds `dlp_ending` (warranty/DLP end of B15/D18) and `result_failed` (a failed test or NCR asks for a snag) in the alert rules screen. Source: `1086_alert_dlp_result_kinds`, spec `docs/plans/specs/alert-dlp-result-kinds.md`.
- 2026-11-29 (N-112, no migration, no API): "/" focuses the screen's list search box (`data-table-search`), behind the `peek_keys` switch; J / K and Arrow keys already cover next and previous row. Spec `docs/spec/row-keys-peek.md`.
- 2026-11-29 (LS-1 item 1, migration 1087, contract 0.15.1087): Owner company links, risk owner user and affected sites picker. Optional fields and `register_links` rows, same site where the target is site-scoped, enforce off. Source: `1087_owner_company_links`, spec `docs/plans/specs/ls1-owner-company-links.md`.
- 2026-11-29 (LS-1 item 1, migration 1088, contract 0.15.1088): Link fields can point at a cluster, a company contact or a site document, and the booking vehicle is a declared link. Optional fields and `register_links` rows, same site where the target is site-scoped, enforce off. Source: `1088_table_link_picker`, spec `docs/plans/specs/ls1-table-link-picker.md`.
- 2026-11-29 (N-080, no migration, no contract change; appends to the Ctrl+Z undo): the register page keeps the last 10 saved edits in a change-history panel (button in the toolbar count); each row reverts its change through the same If-Match save. Browser only. Source: `Register.tsx` `savedToast` + `register-history`.
- 2026-11-29 (N-081, migration 0863, contract 0.15.863): route planner on the site map (pick sites, order, nearest next, distance, map link from Settings > Screens > Map `route_link_url`). Source: `lib/routePlan.ts`, `RoutePlanner.tsx`, spec `docs/spec/map-route-planner.md`.
- 2026-11-28 (A6, no migration, contract 0.15.782): `GET /tasks/{id}/delay-periods` carries `suggestion`, a delay period computed on read (dates prefilled, party guessed from the task group C1/C2 gecol, C3/C4 hlc); the task drawer panel offers it as a fill-the-form button. Source: `delay-periods.service.ts` `suggestDelay`.
- 2026-11-29 (L10 invoiced total, migration 0889, contract 0.15.889): Procurement records carry the derived read-only `invoiced_total` (sum of approved, current, not cancelled invoices naming the order), added in `RegisterService.dtos`, only for callers with Invoices view and only over their regions. Test: `order-invoiced-total.test.ts` (the sum helper); the gating query runs in CI only.
- 2026-11-29 (L10 remainder, migration 0888, contract 0.15.888): five more declared register links (As-built to warehouse movement; Meetings to issue, risk, change and order), same mechanism as 0596 (`register_fields` + `register_links`, no code). Change control to Procurement was already declared (0409). Test: `register-links.test.ts`. Not built here: the invoiced total on the order (needs a rights decision).
- 2026-11-28 (record-event webhooks, migration 0860, contract 0.15.860): the outbound engine (#563) gains record created, status changed, approved and deleted kinds with an optional register filter, ids only. Source: `outbound_on_register_record()`, spec `docs/spec/record-event-webhooks.md`.
- 2026-11-28 (A2, migration 0780, contract 0.15.780): the Risks register shows a derived risk score (probability x impact) and level (bands of the dashboard risk matrix), computed on read, read-only. Source: `registers.service.ts` `withRiskScore`.
- 2026-11-29 (N-070, migration 0849, contract 0.15.849): hardcoded values moved into Settings. Interface gets polling (menu, presence, Data hub seconds), records (recent_max) and charts (tones); the Data hub gets change_days; Calendar gets the tentative-holiday reminder days (`calendar.tentative_reminder_days`, `PUT /settings/calendar/reminder-days`); SiteStatus and AbsenceKind are fixed-code lists that drive the web dropdowns. Source: `0849_settings_hardcoded`, `uiFeatures.ts` `usePollMs`, `lists.ts` `useFixedListCodes`.
- Calendar views (N-061): the shared CalendarGrid shows month (default), week, day or agenda; with the optional `onMove` prop an item can be dragged to another day. No screen passes `onMove` yet: a date change must go through that screen's own save path, rights and audit, so wiring it is a separate decision.
- 2026-11-29 (N-102, migration 0874, contract 0.15.874): the plan-freeze variance report also splits by contractor - the Site Master column AJ Contractor Name (the party of the site's first active CW order, the civil works contractor normally); the report names the field it used (contractor_source; the rule is read on the source tables because the report is SECURITY DEFINER and the Site Master view is not, so no Settings switch fits). Source: `plan_freeze_report`.
- 2026-11-28 (0.15.480, migration 0621): a System Admin freezes the plan under a name (`plan_freezes` + `plan_freeze_rows`, an independent copy of the approved baseline dates of every active site's milestones) and Reports > Workload shows the variance per stage and region and the 50 worst rows, scoped to the caller's regions; freezes are hidden, never deleted (audit `plan_freeze_create` / `plan_freeze_hide`). Source: `insights.service.ts` (plan freezes).
- Access views (N-040, N-045): `GET /users/{id}/effective-access` shows what a person can open today (the same union as their own `GET /me`), and `GET /permissions/unopenable-modules` lists watched modules that no active profile gives View to. Both read only; adding View stays a manual step in the profile editor. N-033: the SLA start note is neutral, not red. No table, no permission change.
- 2026-11-29 (N-035, no migration): the dashboard treemap hides the label of a tile under 4 percent of all sites (tooltip keeps the name) and cuts long labels with an ellipsis. Source: `dashboardCharts.tsx` `treemapLabelText`, spec `docs/spec/dashboard-treemap-funnel.md`.
- 2026-11-29 (perf fix, migration 0871, contract 0.15.871): the 0593 site-complexity coefficient map `_dscf` is built once per transaction and key instead of per dash_core call (the weekly snapshot rebuilt it per region), the weighting setting is read once per call instead of per site row, and applicability is one pass over task_instances; same figures. Source: `dash_build_items` / `dash_build_items_snap`.

- 2026-11-29 (data intake DI-6, no migration, no contract change): the free-layout spreadsheet reader `apps/api/src/master-import/free-layout.ts`. `readFreeLayout(fileName, buf)` guards the package (`guardXlsx`), then finds on every sheet each table: a title above it, a header row that is not the first, blank rows inside, several tables on one sheet, total and section rows set aside with their reason. It returns sheet, header row, columns (letter, header, key, type) and rows by key; formulas are read by their cached value. It is read-only and writes nothing: the staging queue (DI-3) and the file inbox (DI-7) take its tables. Limits (tables, rows, header look-ahead, gap) are constants in the module.
- 2026-11-29 (N-076, migration 0850, contract 0.15.850): the "My day" strip at the top of My Work (the landing page): late, due today, awaiting my approval and followed sites changed, each a link. On/off and the change window are Settings > Screens > Interface (ui.features section my_day). Source: `my-day.service.ts` `day`, `components/MyDayStrip.tsx`.
- 2026-11-29 (data intake DI-12, web only, no migration, no contract change): partial accept. On the batch page, when a batch has valid and invalid rows, `Approve the valid rows` sends the existing `POST /import-batches/{id}/decisions` with scope rows (the loaded valid, pending rows); the rows with errors stay out and are fixed in the file (error report). Same L2 gates per row as the selection bar. No new decision code.
- 2026-11-29 (Package 2, migration 0879, contract 0.15.879): the 0593 site-complexity coefficients derive from `_dic`, the request's own applicability aggregation. Unfiltered views unchanged; filtered and regional views average the coefficient denominator over their in-scope sites and follow the view's exclude-overrides flag, so their weighted figures shift slightly. Source: `dash_build_items` / `dash_build_items_snap`.

