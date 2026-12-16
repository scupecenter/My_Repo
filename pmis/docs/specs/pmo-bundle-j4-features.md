# PMO bundle J-4: missing features H-01..H-16

PMO bundle J-4 (migrations 9690-9699, contract 0.15.9690) builds the PMO features that the
full review found missing: programmes, cross-project dependencies, change control with Kill/Hold
enforcement, portfolio Monte Carlo, portfolio optimization, capacity heatmaps and forecasts,
AI-assisted planning, stakeholders and communications, audit packages, the interactive roadmap,
lessons learned, the benefits rollup, comments on PMO records, controlled documents, and the
read-only executive/funder portal. The bundle is one PR, ordered in three waves; it builds
against current main plus the specified interfaces of the carriers it depends on, and it records
every dependency explicitly. Merge order is J-1 first, then J-2/J-3, then J-4.

## Wave 1 — structure

### H-01 programme management (migration 9690)

A programme groups any number of projects under one portfolio: `pmo_programmes`
(portfolio_id, code, manager, status, lifecycle_stage) and `pmo_programme_projects`
(one programme per project — a project sits in at most one programme). The programme rollup
reports the project count and, once J-1 lands, the site count and the benefits totals; before
J-1 it answers `site_basis: unavailable_until_j1` with null totals instead of an invented
number. No fixed limit anywhere: a programme holds 1, 2, 3, 4, 5 or more projects, and the
acceptance covers several projects.

### H-03 cross-project dependencies (migration 9691)

`pmo_project_dependencies` links project to project with the link vocabulary of #3722
(FS/SS/FF/SF), a lag in days, and a status. One active link per source/target/type. Impact
propagation walks the graph recursively (cycles cut, depth at most 50) and records each
reached project in `pmo_dependency_impacts`; the dependencies board lists the links of one
portfolio. A dependency is visible only when both ends are viewable. The board needs the
`dependencies.board_enabled` toggle on.

### H-07 change control, CCB (migration 9692)

`pmo_change_control_boards` with named members (`pmo_ccb_members`: chair, member, secretary),
`pmo_change_requests` with an automatic code (`PCC-0001`, …), a kind, a cross-project impact
list, a baseline version link and a gate code, `pmo_change_decisions` (approve, reject, hold,
kill) and the `pmo_portfolio_change_log`. A decision is a will, not an enforcement — the
D-05 split: deciding "kill" rejects the change and records it; enforcing it is a separate
step. `pmo_gate_enforce` performs the real enforcement (Kill → terminated, Hold → on_hold)
once J-1 lands; before J-1 it records the decision and the log and answers
`enforced: false, basis: blocked_until_j1`. Enforcement needs a CCB decision record when
`change_control.require_ccb_decision` is on (default true) and `enforcement_enabled` on.
`pmo_baseline_refreeze` supersedes an approved baseline version and opens the next draft
version (max + 1); the change must be approved first.

### H-08 actuals integration

H-08 lives in J-3 item 3هـ and is not duplicated here. J-4 builds only the consumer side:
Monte Carlo inputs carry `actuals_jsonb` (progress, elapsed days), which shrinks the
remaining likely days of that input before the simulation runs.

## Wave 2 — analytics

### H-04 portfolio-level Monte Carlo (migration 9693)

`pmo_monte_carlo_runs` (iterations 100–20000, confidence 50–99, seed, correlation groups,
feed basis manual or site_feed_3393), `pmo_monte_carlo_inputs` (optimistic ≤ likely ≤
pessimistic days, cost low ≤ likely ≤ high, optional actuals) and `pmo_monte_carlo_results`
(P50 ≤ P80 ≤ P95 for finish days and cost, plus the P80 finish date). The simulation is
seeded and deterministic: the same seed and the same inputs give the same percentiles.
Correlated inputs share one draw per iteration per correlation group. The run needs the
`monte_carlo.enabled` toggle on. The per-site feed of #3393 is not duplicated: a run whose
feed basis is `site_feed_3393` reads #3393 when it exists and records its absence otherwise.

### H-05 portfolio balancing / optimization (migration 9694)

`pmo_portfolio_scenarios` (optionally linked to a #1933 what-if scenario, recorded as
`what_if_basis: unresolved_until_1933` until #1933 lands) with `pmo_scenario_projects`
(funded, funding amount, value score 0–100) and `pmo_optimization_runs` (efficient frontier
or constrained, budget cap). The optimizer picks by value per funding under the cap; the
stored chosen funding never exceeds the cap. The run needs the `optimization.enabled`
toggle on.

### H-06 capacity heatmaps, resource charts, forecast (migration 9695)

`pmo_capacity_allocations` (one person, one project, one week, 0–168 hours),
`pmo_capacity_heatmaps` (four weeks from a reference date: allocated, capacity, utilization,
overloaded) and `pmo_resource_forecasts` (average weekly hours over the last four weeks
times the horizon). Capacity comes from #1550 `capacity_plan_cfg()` when it exists, falls
back to the plan default, then to 40 hours; when the plan is absent the heatmap records
`basis: unavailable_capacity_plan` with empty buckets. Computing needs the
`capacity.heatmap_enabled` toggle on.

### H-09 AI-assisted planning / forecast (migration 9696)

`pmo_ai_forecasts` (delay or cost), `pmo_ai_next_actions` (priority, open/done/dismissed)
and `pmo_ai_assist_calls` (the link to a #3799 ask call). The delay forecast extrapolates
from progress (elapsed / progress − planned duration); a cost forecast has no live model
yet, so it is always recorded with `basis: unavailable_until_3872` and a null value — the
bundle never invents a cost number. The assistant composes its summary from the live
programmes, next actions and forecasts and records an assist link; the link stays
`unlinked_until_3799` until #3799 lands. No live AI call is made by this bundle. Saving
needs `ai.forecast_enabled` on; the assistant needs `ai.assistant_enabled` on.

### H-02 stakeholder and communications management (migration 9697)

`pmo_stakeholders` (name, role, influence and interest 1–5, a contact note only — no
emails or phone numbers are stored), `pmo_communication_plans` and
`pmo_communication_items` (channel in-app/email/sms/whatsapp, cadence, report reference,
next due). This is planning only: sending stays with the notification system, and no
SMTP/VAPID/JOBS activation happens here. The stakeholder map is the 25-cell
influence/interest grid with the manage-closely / keep-satisfied / keep-informed / monitor
counts.

## Wave 3 — light

### H-10 scheduled audit / compliance report packages (migration 9698)

`pmo_audit_packages` (gate, approval, audit-log or retention evidence bundles, draft or
sealed) with `pmo_audit_package_items` — one summary item per evidence kind with counts
and id ranges, never per-row copies. An audit-log package covers at most 31 days and 5000
rows; its seal is the SHA-256 over the audit-log id range (`pmo_audit_log_range_hash`).
A retention package cites `audit_log_archive` when #2928 exists, otherwise
`retention_basis: unavailable_until_2928`. Building and sealing need the
`audit.packages_enabled` toggle on.

### H-11 interactive portfolio roadmap (migration 9699)

`pmo_roadmap_items` (milestone, planned date), `pmo_roadmap_scenarios` and
`pmo_roadmap_moves` (drag = a move inside a scenario; applying a scenario moves the
planned dates, with If-Match). Applying needs the `roadmap.enabled` toggle on.

### H-13 lessons-learned extension (migration 9699)

`pmo_lessons` (source gate, closure or other; the source reference is a gate code or a
project id) and `pmo_lesson_suggestions` (auto-suggested lessons, accepted or dismissed).
`pmo_lesson_required` answers whether a lesson is mandatory at a gate or at closure from
the `lessons.mandatory_at_gate` / `mandatory_at_closure` switches (both default off) and
whether one is missing. Change control consults it when deciding: a missing mandatory
lesson blocks approval when the switch is on. Auto-suggest is on by default
(`lessons.auto_suggest_enabled: true`) and only suggests from lessons already recorded.

### H-15 portfolio-level benefits realization rollup (migration 9699)

`pmo_benefit_rollups` aggregates the J-1 `pmo_benefit_reviews` through
`pmo_benefit_goal_links`, with the goal target read from `goal_key_results.target`.
Before J-1 it stores `basis: unavailable_until_j1` with null totals — never zero, never
an invented total. Computing needs the `benefits.rollup_enabled` toggle on.

### H-12 comments / @-mentions on PMO records (migration 9699)

`pmo_comment_links` attaches a `comments` row to one of eleven PMO record types
(programme, dependency, change, scenario, forecast, stakeholder, audit package, roadmap
item, lesson, controlled document, benefits rollup). Mentions stay in `comment_mentions`
and are returned with the linked comments. Linking needs the `comments.enabled` toggle on.

### H-14 controlled documents / evidence packages for gates (migration 9698)

`pmo_gate_evidence` (gate code, project, document file, kind evidence/approval/minutes)
and `pmo_controlled_documents` (draft → controlled → superseded, forward only). A
controlled document needs the `documents.controlled_enabled` toggle on.

### H-16 read-only executive / funder portal (migration 9699)

`pmo_portal_grants` (executive or funder, optional expiry, one grant per portfolio/user/
role) and a read-only portal view: programme and project counts, the next ten milestones,
the latest benefits rollup and the open next-action count. A grant admits reads only;
an expired grant admits nothing; a System Admin needs no grant. There is no write route
for the portal. The portal needs the `portal.enabled` toggle on.

## Settings

One versioned document, `pmo.features.settings` (Settings > Data > PMO features), holds
every toggle and number of this bundle. Every behaviour gate defaults off, except
`change_control.require_ccb_decision` (true) and `lessons.auto_suggest_enabled` (true).
The settings page also shows the dependency record: which carriers this bundle builds on
(J-1, #3722, #3393, #1550, #3799, #2928/#3829, #1933, #3864, J-2, J-3) and whether each
one is present in the running database. The record is live: it probes the database, it
does not hard-code the answer.

## Dependencies

| Dependency | Present on main | J-4 behaviour while absent |
| --- | --- | --- |
| J-1 project object / portfolios / benefit reviews | No | Programmes, rollups, enforcement and the benefits rollup record `unavailable_until_j1` / `blocked_until_j1` / `unresolved_until_j1` and never invent a number |
| #3722 typed links | Yes (`task_predecessors`) | Dependency link types reuse its FS/SS/FF/SF vocabulary |
| #3393 per-site Monte Carlo | No | Monte Carlo runs on manual inputs; site feed basis records its absence |
| #1550 person capacity | No | Heatmaps fall back to the plan default, then 40 hours; empty buckets when the plan is absent |
| #3799 AI ask | No | Assistant links stay `unlinked_until_3799` |
| #2928/#3829 retention | No | Retention packages record `unavailable_until_2928` |
| #1933 what-if | No | Scenarios record `what_if_basis: unresolved_until_1933` |
| #3864 (benefit goal link target) | No | Benefits rollup is unavailable until J-1 |
| J-2 audit / gates | No | Audit packages build from the audit log only |
| J-3 baseline / H-08 | No | Refreeze works on `baseline_versions`; H-08 is consumed, not duplicated |

## Links and relations

- Programmes → projects (logical uuids; the project object is J-1). Dependencies →
  projects (logical). Change requests → baseline versions (direct FK), → CCB boards.
  Monte Carlo runs → inputs → results. Scenarios → scenario projects (→ #1933 what-if,
  logical). Capacity allocations → users (direct FK). AI forecasts / next actions →
  projects (logical). Stakeholders → portfolios (logical). Audit packages → items.
  Gate evidence → document files (direct FK). Controlled documents → document files
  (direct FK). Roadmap items → projects (logical). Lessons → projects (logical).
  Benefits rollups → J-1 benefit reviews (dynamic SQL). Comment links → comments
  (direct FK). Portal grants → users (direct FK). Every new table is guarded: RLS
  forced, definer-only access, no public access.

## Acceptance

- Settings document: version 0, gates off, version bumps on save, 428 without If-Match,
  412 on a stale version, 403 for a non-admin write.
- Programme over three projects: create, list, rollup with null site count and
  `unavailable_until_j1` basis; a project in a second programme is refused (409).
- Dependency: self-link refused (422), active duplicate refused (409), board lists two
  links, propagation reaches two projects, closure reaches two.
- Change control: board and member, change `PCC-0001`, decide kill, enforce answers
  `blocked_until_j1` before J-1, change log holds the decided and enforced actions.
- Monte Carlo: two inputs including actuals, same seed twice gives identical P50/P80/P95,
  P50 ≤ P80 ≤ P95, P80 finish date present.
- Optimization: chosen funding never exceeds the 300 cap; the frontier is non-empty.
- Capacity: allocation, heatmap records `unavailable_capacity_plan` with empty buckets
  before #1550, four-week forecast from allocations.
- AI: delay 0 at 50% progress over 20 planned days with 10 elapsed; cost
  `unavailable_until_3872` with a null value; no progress → `unavailable_no_progress`;
  next action to done; assistant summary contains the question, link
  `unlinked_until_3799`.
- Stakeholders: map counts the 5×5 stakeholder as manage-closely; comms plan and item.
- Audit package: build, seal with a 64-hex SHA-256, retention basis
  `unavailable_until_2928`.
- Roadmap: item, scenario, move, apply moves the date by one month.
- Lessons: closure lesson recorded, required true and missing false for that project,
  missing true for another.
- Benefits rollup: basis `unavailable_until_j1`, null totals.
- Comments: linked comment with its @-mention returned.
- Portal: grant admits the admin view (three projects, rollup basis
  `unavailable_until_j1`); an outsider gets 404.
- The system works with any number of projects: the acceptance above uses three, and no
  table, check or query caps the count.


Engine unification (package D): duplicate stores removed — capacity allocations (#3868 `pmo_allocations` only; heatmap/forecast snapshots computed from it, basis unavailable_until_pmo04_3868 before merge), benefit rollups (computed read-only over #3864 registers), controlled documents (document slots #2082), comment links (comment engine #1941). Monte Carlo survivor is here (9693, most complete: correlated inputs, seed, P50/P80/P95) integrated with #3914 scenario identity (`scenario_id` + `source_kind=monte_carlo` ref); portfolio/roadmap scenarios are detail rows linked by `scenario_id`, identity in #3914. #3949 report must consume `pmo_monte_carlo_runs_json/run_json`, never simulate its own.

## Explicit programme entity (P5)

Portfolio > programmes + direct projects. A programme carries sponsor, benefits owner (post-closure), description ar/en, planned dates and budget amount/currency. Membership consistency is enforced, never silently repaired: a project joins only a programme of its own portfolio, and a programme cannot move portfolio while its projects belong to another. Settings `programmes.enabled` / `require_sponsor_on_active` / `require_benefits_owner_on_close` are complete ar/en settings, OFF by default. Save/membership emit `pmo/programme_changed` to the #3471 intake when present.
