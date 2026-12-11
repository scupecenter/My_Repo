# PMO-15 — Integration wiring (PMO-15, migration 9614, contract 0.15.9614)

The last PMO item: wire everything together and prove there are zero gaps. This PR builds the
connector registry, the cross-module wiring map with live verification, and the unified error-state
surface. It builds no PMO module itself — it verifies the thirteen sibling PRs and records the
external connectors they depend on.

## 1. External connectors inventory

`pmo_connectors` (migration 9614) is the registry: one row per connector with its key, kind, source
PR, state (`pending`, `active`, `paused`, `down`, `not_configured`), health (`ok`, `degraded`,
`down`, `unknown`) and its current error state (`error_code`, `error_message`, `error_since`).
The seed is the state verified live on 2026-12-11 — every source PR is open and unmerged, so
every connector starts `pending` / `unknown` with error `unmerged_dependency`:

| Connector | Source | State on 2026-12-11 |
|---|---|---|
| ERP | PR-A #3781 (head 4995bbdd48a8); gaps #3854 (head 1057c67fe0) | pending — ERP data is not live yet |
| Dashboard (ERP screens) | PR-B #3784 (head 691d3cb5d619, mergeable false, needs rebase) | pending — the inbound binding shows data-unavailable until it lands |
| Connect | #3812, #3813 (head c18f69d84b2e), #3814 | pending — Connect data is not live yet |
| Mobile | #3856 (Capacitor conversion) | pending — mobile data is not live yet |
| OData / BI feed | #3849 (9789, `odata.datasets`); BI feed #1751 over the Report Center | pending — the BI feed is not live yet |

A connector state changes only through the guarded writer `pmo_connector_update_state`
(admin.settings edit for all regions, reason, audit `pmo_connector_update`). The registry records
the fact; it never invents health. A connector reports `ok` only after its source is merged and
its health is confirmed.

## 2. Cross-module data links

The chain is intake → gates → allocation → WBS → finance → risk → reports → export → contracts →
benefits → PMO type setting, with the PMO entry page in front of it. The wiring map lives in the
API (`PMO_MODULES`, `PMO_LINKS` in `pmo-integration.service.ts`), and every entry was verified
against the live trees of the thirteen sibling PRs (their file lists and migration SQL, read
2026-12-11):

| Module | PR | Migration | Probes (must all exist for "verified") |
|---|---|---|---|
| Entry + portfolio dashboard | #3870 | — (no migration) | Web only (`Pmo.tsx`, `api/pmo.ts`): no database object to probe |
| Intake + scoring + funding | #3863 | 9612 | `pmo_demands`, `pmo_demand_scores`, `pmo_funding_scenarios` |
| Stage gates | #3871 | 9795 | `pmo_stage_gate_definitions`, `pmo_stage_gate_decisions` |
| Allocation | #3868 | 9612 | `pmo_allocations`, `pmo_allocation_simulations` |
| Cross-project risk | #3869 | 9794 | `pmo_risk_responses`, `pmo_risk_exposure_snapshots` |
| WBS + scheduling | #3873 | 9613 | `pmo_wbs_nodes`, `pmo_wbs_dependencies`, `pmo_schedule_runs` |
| Finance | #3872 | 9613 | `pmo_funding_sources`, `pmo_ledger_entries`, `pmo_fx_rates` |
| Reports | #3874 | 9794 | `pmo_report_runs`, `pmo_reports_state()` |
| Export | #3866 | 9612 | `pmo_export_settings_json()` (settings key `pmo_exports`, no table) |
| Benefits (BRM) | #3864 | 9612 | `benefits_realization_rules()` (generic registers, no new table) |
| Contracts | #3867 | 9612 | `pmo_contracts`, `pmo_contract_events` |
| PMO type setting | #3865 | 9612 | `pmo_type_get()`, `pmo_types_all()` (settings key `pmo.type`) |
| ERP verification fixes | #3862 | 9793 | `integration_links` (9569) |

A link is `verified` only when both of its ends are verified; `pending` while an end is
unmerged; `missing` when an end is only partly present (a merged PR must have all of its
probes — partial presence is an error, not a pass). `GET /pmo-integration/wiring` returns the
whole map with evidence (the missing probe names). `POST /pmo-integration/wiring/verify`
(rate-limited 10/min/user) writes one journal row per module and link into `pmo_wiring_checks`,
so every verification can be read back.

Verified live 2026-12-11, before this PR: all thirteen sibling PRs are open, ready (not draft),
twelve mergeable true (`#3862` mergeable false). With none of them merged, this PR's wiring
endpoint reports all 13 modules pending, all 11 links pending, and 29 gaps (13 + 11 + 5
connector errors) on a database at main + 9614. That is the honest starting point: the gaps
close one by one as the siblings merge, and the endpoint shows it without any code change.

## 3. Error states

`GET /pmo-integration/error-states` is the single surface the PMO dashboard reads: one entry per
module, per link and per connector that is not verified, with a code and a message. Codes:

- `unmerged_dependency` — the source PR is open and unmerged.
- `missing_erp_contract` — the ERP contract the module needs is not present (Dashboard inbound
  binding; the ERP screens PR #3784).
- `connector_down` — a live connector stopped answering (set by an admin with a reason).
- `data_unavailable` — a module is partly present, or data cannot be read.
- `not_configured` — the connector was never configured.

Dashboard rule (binding on every PMO screen): **show data-unavailable, never zero**, for any
module, link or connector that is not verified. A missing ERP contract or an unmerged dependency
must never render as an empty portfolio, a zero budget or a green health score.

## 4. Wiring verification checklist (zero gaps)

- [ ] Every PMO module in §2 has its probes in the database (endpoint: `GET /pmo-integration/wiring`).
- [ ] Every link in the chain is verified (same endpoint; `gaps` is 0).
- [ ] Every connector in §1 is `active` + `ok`, or carries an explicit error state with a reason.
- [ ] `GET /pmo-integration/error-states` returns `unavailable: false` when all of the above hold.
- [ ] A verify run is journaled (`pmo_wiring_checks`, 24 rows per run) and readable back.
- [ ] The PMO dashboard renders data-unavailable (not zero) for every item the endpoint flags.

## 5. Merge-time renumbering plan (migration collisions — do not edit the other PRs)

Verified from the live file lists of all thirteen siblings (2026-12-11):

- **9612 is claimed by six PRs:** PMO-02 #3863, PMO-04 #3868, PMO-10 #3866, PMO-11 #3864,
  PMO-12 #3867, PMO-13 #3865. Only one of them can keep 9612; the other five renumber at merge
  time (each renumber touches its `prisma/migrations/<n>_…/migration.sql` mirror pair and every
  mention of the number in its spec, changelog fragment, openapi Versions entry and tests).
- **9613 is claimed by two PRs:** PMO-06 #3873 and PMO-07 #3872. One keeps 9613; the other
  renumbers at merge time.
- **9794 is claimed by two PRs:** PMO-05 #3869 and PMO-09 #3874. One keeps 9794; the other
  renumbers at merge time.
- **9614 (this PR) is free** on main (highest migration on main is 9611) and in every sibling
  tree checked, so this PR keeps 9614. Contract 0.15.9614 likewise.
- Merge order decides who keeps each number: the first of a colliding group to merge keeps it.
  The wiring endpoint does not depend on the numbers — it probes object names, so a renumber
  changes nothing here. The relations map and this spec record the plan; the renumbers themselves
  happen in the sibling PRs at merge time, not in this PR.

## 6. What this PR does not do

- It does not merge, close or edit any other PR (the renumbering plan above is a plan, not an edit).
- It does not rebuild any module: the Report Center, the quorum/approval engines, the what-if
  engine, the capacity plan, the baseline writer and the ERP backend are consumed, not duplicated.
- It does not gate anything on the PMO type: the type is a setting owned by PMO-13, read live
  where a module needs it; the wiring status is the same in every type.
- Tests and SQL are not run here (API-only build, no database, no installed dependencies); CI on
  this PR runs them (`pmo-integration.test.ts`, `PmoIntegrationSettings.test.tsx`).

## Files

- Migration 9614 (+ mirror `db/sql/9614_pmo_integration_wiring.sql`): `pmo_connectors`,
  `pmo_wiring_checks`, `pmo_connectors_json()`, `pmo_connector_update_state()` (guarded, audited).
- API `pmo-integration/*`: `GET /pmo-integration/connectors`, `PATCH /pmo-integration/connectors/:key`,
  `GET /pmo-integration/wiring`, `POST /pmo-integration/wiring/verify`, `GET /pmo-integration/error-states`.
- Web: `api/pmoIntegration.ts`, `pages/settings/PmoIntegrationSettings.tsx` (+ test), route
  Settings > Screens > PMO integration, i18n `pmoIntegration.*` (en + ar), mock handlers.
- Contract 0.15.9614: `contracts/openapi.yaml` (5 paths, 7 schemas), `api/schema.d.ts` (hand-updated,
  `gen:api` must confirm in CI), Prisma models `PmoConnector`, `PmoWiringCheck`.
- Docs: this spec, changelog fragment, relations-map entry, data-reset entry, HANDOVER line.
