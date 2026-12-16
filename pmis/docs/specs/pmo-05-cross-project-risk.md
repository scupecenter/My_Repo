# PMO-05 — Cross-project risk response, aggregation and exposure trend

- Status: built (2026-12-11)
- Migration: `9794_pmo_cross_project_risk`
- Contract: `0.15.9905`
- PMO tab: row 20

## What this is

The cross-project layer on top of the risk registers that already exist.
It does not rebuild them: the Risks register (`register_records`,
`register_key = 'risks'`), the editable 5x5 matrix (N-077), the derived
score and level (0780: score = probability x impact; bands low 1-4,
medium 5-9, high 10-16, critical 20-25), the RG "Create issue" on a
Materialized risk (5139) and the issue<->risk link (0322) are all reused
as they are. What was missing — and what this builds — is the portfolio
view across projects: responses to a risk at portfolio level, the roll-up
of every project's risks into one view, and the exposure over time.

Projects are sites in this system: there is no projects table on main
(9611), so a site (`site_code`) is the project-level cut.

## Requirements

1. **Response.** A risk can hold several portfolio-level responses
   (strategy, status, owner, due date, notes), each linked to a site and
   to a portfolio. The single-risk `response` / `mitigation` text of the
   register is untouched.
2. **Aggregation.** The risks of every project rolled up into one
   portfolio view: portfolio totals, per-site rows, band counts, top
   risks, open and overdue responses.
3. **Exposure trend.** Weekly snapshots of the portfolio exposure, so the
   exposure over time is a series, not a single reading.
4. **Settings.** `pmo.risk`: trend window, snapshot weekday, top-risks
   count, whether closed risks count. `pmo.type` is read and reported
   only.
5. **PMO type is a setting, never a gate.** Every feature here is
   available in every type (supportive, controlling, directive,
   strategic). The type starts in `controlling`.

## Decisions

- **Portfolio linkage is a join contract for PMO-01.** `portfolio_id`
  (uuid, no foreign key until PMO-01 lands its table) on the two new
  tables holds the PMO-01 portfolio key. The aggregation narrows by
  portfolio on its own as soon as a `pmo_portfolio_sites(portfolio_id,
  site_id)` membership table exists (checked with `to_regclass` at run
  time; `portfolio_membership_applied` says whether it did). Until then
  a portfolio roll-up covers every risk in the caller's scope. Nothing
  here creates or owns a portfolio table.
- **The type switch belongs to PMO-13** (migration 9612, PR #3865:
  `pmo_type_get` / `pmo_type_set`). This item only seeds the same
  `pmo.type` key with the same value (`"controlling"`, `ON CONFLICT DO
  NOTHING`, so whichever lands first wins and they agree) and reads the
  row directly for display — `pmo_type_get` needs an admin.settings
  view, so the aggregation readers cannot use it for a plain risks
  viewer.
- **Exposure** is the sum of the open risks' scores. Open means the
  status is not `Closed` (case-insensitive); a risk with no status counts
  as open. Unrated risks (no valid probability/impact 1-5, number or
  numeric text) have no score, count as `unrated`, never zero.
  Closed risks are excluded from the exposure by default
  (`include_closed` false).
- **Attribution.** A risk is attributed to every site in its
  `affected_site_list` that exists, else to the record's own `site_id`,
  else to no site. Unassigned risks are counted in `unassigned_total`,
  not in any site row; they stay in the portfolio totals either way.
- **Response vocabulary.** Strategies: avoid | mitigate | transfer |
  accept | escalate. Statuses: planned | in_progress | done |
  cancelled. Overdue = open (`planned` / `in_progress`) and `due_date`
  before today. `completed_at` is set when the status becomes `done`
  and cleared when it leaves `done`. Updates use If-Match on
  `row_version` (412 on stale).
- **Snapshots.** One frozen reading per day, scope (`portfolio` |
  `site`) and captured region scope (`region_ids`: null = every region,
  else the capturer's regions, frozen with the numbers); a second
  capture the same day in the same scope refreshes that row only
  (unique index on date / scope / coalesced site / portfolio / region
  scope). The trend returns a snapshot only to a caller whose regions
  cover the captured scope (an all-regions snapshot only to an
  all-regions caller), widest visible scope first within a week; it is
  one row per ISO week (Monday) from those snapshots plus the live
  reading, and a week with no snapshot in scope shows null exposure,
  never zero. No scheduled snapshot job: capture is on demand (jobs
  stay off).
- **Scope.** The caller's regions always limit the risks (the `p_scope`
  parameter, the 0869 pattern). A caller with no risks regions at all
  gets `{ available: false }` on the reads instead of an error.

## What was built

- Migration `9794_pmo_cross_project_risk` (mirror in
  `pmis/db/sql/9794_pmo_cross_project_risk.sql`, byte-identical):
  tables `pmo_risk_responses` and `pmo_risk_exposure_snapshots` (RLS
  enabled, no policy; doors via `pmis_definer` only), trigger
  `pmo_risk_response_touch` (stamps `updated_at`), functions
  `pmo_risk_settings_validate`, `pmo_risk_settings`,
  `admin_save_pmo_risk_settings`, `pmo_risk_visible`,
  `pmo_portfolio_site_ids`, `pmo_risk_exposure_now`,
  `pmo_risk_aggregation`, `pmo_risk_exposure_trend`,
  `pmo_risk_responses_json`, `pmo_risk_response_create`,
  `pmo_risk_response_update`, `pmo_risk_exposure_capture`; seeded
  settings rows `pmo.risk` and `pmo.type`; data-reset coverage
  (KEEP, next to `access_requests`).
- API `src/pmo-risk/`: `pmo-risk.rules.ts` (pure rules), `pmo-risk.service.ts`
  (thin service), `pmo-risk.controller.ts` (zod `parse`):
  `GET /pmo/risks/aggregation`, `GET /pmo/risks/exposure-trend`
  (weeks 4-52, default 12), `GET /pmo/risks/{risk_id}/responses`,
  `POST /pmo/risks/{risk_id}/responses` (201),
  `PATCH /pmo/risk-responses/{response_id}` (row_version in body),
  `POST /pmo/risks/exposure-snapshots` (201),
  `GET /pmo/risks/settings`, `PUT /pmo/risks/settings` (reason 3-1000
  chars, audited). Reads need the caller's `risks.view` regions;
  response writes need `risks.edit`; settings need `admin.settings`.
  Wired into `app.module.ts`.
- Web: `lib/pmoRisk.ts` + test, `components/PmoRiskPortfolio.tsx` +
  test (totals, band chips via `BAND_TONE`, per-site table, top risks
  with an Open-record button to the register record via `record_id`,
  trend list), `pages/PmoRisk.tsx` (`/pmo/risks`, route in `App.tsx`),
  `pmoRisk` keys in `en.json` / `ar.json` (30 keys, parity verified).
- Docs: this spec, the changelog fragment, relations-map rows,
  HANDOVER entry, openapi history line + `/pmo/risks/*` paths +
  `PmoRisk*` schemas (contract 0.15.9905).

## Covered

- Roll-up: totals, band counts (incl. unrated), unassigned, per-site
  rows, top risks with `record_id`.
- Response create / list / update: overdue on a past due date,
  `completed_at` on done, stale `row_version` -> 412, bad strategy ->
  422, no-edit caller -> 403.
- Snapshot capture: second same-day capture refreshes the same row;
  trend: 12 Monday rows, `weeks=4` -> 4 rows, `weeks=3` -> 422, site
  capture without a site -> 422.
- Settings read / save: `pmo_type` `controlling`, `trend_weeks` 8
  saved, bad value / no reason -> 422, non-admin -> 403.

## Left out (not this item)

- The portfolio structure, picker, menu entry and drill-down: PMO-01.
  The page is reachable directly at `/pmo/risks` until the menu entry
  lands.
- The PMO type switch: PMO-13 (migration 9612, PR #3865).
- A scheduled snapshot job: jobs stay off; capture is on demand.
- No responses section on the risk record page: top risks link to the
  register record instead.
- The portfolio-membership narrowing (`pmo_portfolio_sites`) cannot be
  exercised until PMO-01 lands its table; the branch is guarded by
  `to_regclass` and reports `portfolio_membership_applied`.

## Tests

- `test/pmo-risk.rules.test.ts` — pure unit tests (no DB).
- `test/pmo-risk-aggregation.test.ts` — live-DB integration test
  (region 6): roll-up (open_total 3, exposure 29 = 25+4, bands
  critical 1 / low 1 / unrated 1, unassigned 1, site filter, bad uuid
  -> 422, no-region caller -> `available: false`), responses,
  snapshots + trend, settings.
- `apps/web/src/lib/pmoRisk.test.ts`, `components/PmoRiskPortfolio.test.tsx`.
- Not run locally (no local build or DB per the build method); CI on
  the PR is the first execution.
