# PMO-02: demand intake, scoring, funding decisions and funding scenarios

- Migration: 9612 (`pmis/apps/api/prisma/migrations/9612_pmo_demand_intake_scoring/migration.sql`, mirrored byte-identical in `pmis/db/sql/9612_pmo_demand_intake_scoring.sql`).
- Status: new build. Nothing on main covers PMO demand scoring, funding or scenarios: the intake forms on main (0730) are public site-triage forms, and warehouse "demand" is stock demand, not project demand.

## What it adds

1. **Demand intake** — any signed-in user submits a project demand (a proposal) for a site: title, description, site, requested amount. Codes are `PMO-D-0001` and up. The requester may withdraw an own demand while it is still submitted or scored. Demands link to `sites` (the project/site structure; there is no projects table, see 9611) — no new project table is built.
2. **Scoring** — one score of 0 to 5 per criterion in force, all of them. Criteria and weights live in settings and must add to 100. The weighted total (0 to 5) is stored on the demand with the weight in force when scored, so a later change of weights never rewrites history. A submitted demand becomes scored; a scored demand may be re-scored while undecided.
3. **Funding ceiling and funding decision** — a System Admin accepts, defers or rejects with a reason. Accept needs a score and a funding amount; the amount may not exceed the requested amount, and the cumulative accepted funding may not exceed the funding ceiling when one is set. Defer and reject carry no funding. Every transition is audited and the requester is notified.
4. **Funding scenarios** — named what-if funding levels. The allocation is computed on read: accepted demands are committed funding, then scored (undecided) demands are taken in total-score order until the level runs out. A scenario never moves money. Each line carries its site and region, and the crew count of the region comes from the capacity plan (`capacity_plan_state()`), so the scenario reads the shared capacity data instead of rebuilding it.

## Settings (all of them, under every PMO type)

`GET/PUT /settings/pmo-demand` (settings key `pmo.demand`): the scoring criteria with weights and the funding ceiling (`null` = no ceiling). Defaults: five criteria (strategic fit 30, value 25, readiness 20, risk 15, cost efficiency 10), no ceiling.

CG-07: the PMO type (`supportive`, `controlling`, `directive`, `strategic`, starting in `controlling`) has one home, the `pmo.type` setting of PMO-13 (#3865). This build reads it live from that row whenever it exists (the stored `pmo.demand` value is only the fallback until #3865 lands), shows it read-only, and refuses a save carrying a different type. No door, no list and no decision here branches on it, so every feature and every setting is available under every type.

## Decision rights (no new gate logic)

Scoring, deciding and saving settings/scenarios are System Admin doors with a reason, step-up and If-Match, following the 9402 precedent (the requester may not decide an own demand). The decision records an optional `governance_decision_id`: when the governance/quorum engine records a decision, its id is attached here (`decision_source` `governance_quorum`); until then decisions are direct (`decision_source` `pmo_direct`). No gate logic is duplicated.

## Relations, links, triggers

- `pmo_demands.site_id` references `sites(id)`; `requested_by` / `decided_by` reference `users(id)`; `pmo_demand_scores.demand_id` references `pmo_demands(id)` with `ON DELETE CASCADE`; `pmo_funding_scenarios.created_by` references `users(id)`.
- RLS is enabled on all three tables with no policy; only the `SECURITY DEFINER` doors (owner `pmis_definer`) touch them, exactly as 9402.
- No triggers are added: `row_version` is bumped by the doors, and the weighted total is computed by `pmo_demand_score`.
- Data reset: KEEP (decision records tied to users, patched into `data_reset_plan()` next to `access_requests`, 0361 pattern).
- Web: `/pmo-demands` (list, submit, score, decide, withdraw) and Settings > Screens > Demand intake and scoring (settings + scenarios + allocation).

## API

- `GET/PUT /settings/pmo-demand`
- `GET /pmo-demands?status=&mine=1`, `GET /pmo-demands/{id}` (with per-criterion scores), `POST /pmo-demands` (201), `POST /pmo-demands/{id}/score`, `POST /pmo-demands/{id}/decide`, `POST /pmo-demands/{id}/withdraw`
- `GET /pmo-funding-scenarios`, `GET /pmo-funding-scenarios/{id}` (allocation), `POST /pmo-funding-scenarios` (create or update)

## Tests

`pmis/apps/api/test/pmo-demand.test.ts`: settings defaults and weight validation, intake and withdrawal, scoring totals, self-decision refusal, ceiling enforcement, scenario allocation order and run-out, duplicate scenario names.

## Follow-ups (not in this PR)

- The governance/quorum engine (#3528) and the unified permission/approval engine (#1940) are unmerged; when they land, their decision ids attach through `governance_decision_id` with no schema change.
- The shared simulation engine (PMO-06) and portfolio aggregation (PMO-04) consume these demands; they are not built here.
- Accepting a demand does not create a project here: the demand already links an existing site, and there is no `projects` table yet. The project object and the demand-to-project conversion (exactly one project on acceptance) belong to the unified-foundation and pipeline bundles, not to PMO-02.
