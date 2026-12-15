# PMO-15 — Integration wiring (PMO-15, migration 9614, contract 0.15.9614)

The last PMO item: wire everything together and prove there are zero gaps. This PR builds the
connector registry, the cross-module wiring map with live verification, and the unified error-state
surface. It builds no PMO module itself — it verifies the thirteen sibling PRs and records the
external connectors they depend on.

## 1. External connectors inventory

`pmo_connectors` (migration 9614) is the registry: one row per connector with its key, kind, source
PR, a live probe (a table or function that must exist in this database, or `manual` for the
web-only dashboard screens), state (`pending`, `active`, `paused`, `down`, `not_configured`),
health (`ok`, `degraded`, `down`, `unknown`) and its current error state (`error_code`,
`error_message`, `error_since`). `updated_at` is stored on the row and is never null.

The catalogue never claims a pull-request state. `pmo_connectors_json()` derives each connector's
effective state from its probe on every read:

- Probe absent: `pending` / `unknown` / `unmerged_dependency`, whatever state was stored — the
  catalogue can never claim a capability this database does not have. The stored state takes
  effect once the capability lands, with no code change.
- Probe present, no admin-set state: `active` / `ok` with no error — except ERP, which is
  `not_configured` until an integration link exists in `integration_links`.
- Admin-set state (set through the writer below): respected once the probe is present.
- Dashboard (ERP screens) is web-only with no database object, so its probe is manual: its stored
  state is set by a settings admin with a reason when the screens land.

| Connector | Source | Probe |
|---|---|---|
| ERP | #3862 (`integration_links`) | `integration_links_json()` |
| Dashboard (ERP screens) | #3784 | manual (web-only) |
| Connect | #3812, #3813, #3814 | `channels_features()` |
| Mobile | #3856; connect-mobile devices/push/sync | `mobile_features()` |
| OData / BI feed | #3849 | `bi_odata_state()` |

A connector state changes only through the guarded writer `pmo_connector_update_state`
(admin.settings edit for all regions — role permission plus all-regions membership scope —
a reason of 3 to 500 characters, validated state/health/error sets, an active and healthy
connector carries no error, audit `pmo_connector_update`). The registry records the fact; it
never invents health.

## 2. Cross-module data links

The chain is intake → gates → allocation → WBS → finance → risk → reports → export → contracts →
benefits → PMO type setting, with the PMO entry page in front of it. The wiring map lives in the
API (`PMO_MODULES`, `PMO_LINKS` in `pmo-integration.service.ts`), and every entry was verified
against the live trees of the thirteen sibling PRs (their file lists and migration SQL, read
2026-12-11):

| Module | PR | Migration | Probes (must all exist for "verified") |
|---|---|---|---|
| Entry + portfolio dashboard | #3870 | 11614 | `portfolio_insight_json()`, `portfolio_exceptions_json()` |
| Intake + scoring + funding | #3863 | 9612 | `pmo_demands`, `pmo_demand_scores`, `pmo_funding_scenarios` |
| Stage gates | #3871 | 9795 | `pmo_stage_gate_definitions`, `pmo_stage_gate_decisions` |
| Allocation | #3868 | 9647 | `pmo_allocations`, `pmo_allocation_simulations` |
| Cross-project risk | #3869 | 9794 | `pmo_risk_responses`, `pmo_risk_exposure_snapshots` |
| WBS + scheduling | #3873 | 9648 | `pmo_wbs_nodes`, `pmo_wbs_dependencies`, `pmo_schedule_runs` |
| Finance | #3872 | 9613 | `pmo_funding_sources`, `pmo_ledger_entries`, `pmo_fx_rates` |
| Reports | #3874 | 9649 | `pmo_report_runs`, `pmo_reports_state()` |
| Export | #3866 | 9630 | `pmo_export_settings_json()` (settings key `pmo_exports`, no table) |
| Benefits (BRM) | #3864 | 9628 | `benefits_realization_rules()` (generic registers, no new table) |
| Contracts | #3867 | 9636 | `pmo_contracts`, `pmo_contract_events` |
| PMO type setting | #3865 | 9629 | `pmo_type_get()`, `pmo_types_all()` (settings key `pmo.type`) |
| ERP verification fixes | #3862 | 9793 | `integration_links`, `integration_links_json()` |

A link is `verified` only when both of its ends are verified; `pending` while an end is
unmerged; `missing` when an end is only partly present (a merged PR must have all of its
probes — partial presence is an error, not a pass). `GET /pmo-integration/wiring` returns the
whole map with evidence (the missing probe names). `POST /pmo-integration/wiring/verify`
(rate-limited 10/min/user) writes one journal row per module and link into `pmo_wiring_checks`,
so every verification can be read back.

The gap count is computed live on every read: unverified modules + unverified links +
connectors carrying an error. As each sibling capability lands in the database its probes
verify and the gaps close one by one with no code change; when every module and link is
verified and every connector is active (or explicitly configured), `gaps` is 0 and
`error-states` returns `unavailable: false`.

## 3. Error states

`GET /pmo-integration/error-states` is the single surface the PMO dashboard reads: one entry per
module, per link and per connector that is not verified, with a code and a message. Codes:

- `unmerged_dependency` — the capability is not present in this database yet (its probe is absent).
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

## 5. Merge-time renumbering (migration collisions — resolved 2026-12-12)

Verified from the live file lists of all thirteen siblings (2026-12-11); the renumbers landed in the sibling PRs on 2026-12-12:

- **9612 stays with PMO-02 #3863.** PMO-04 #3868 is 9647, PMO-10 #3866 is 9630, PMO-11 #3864 is 9628, PMO-12 #3867 is 9636, PMO-13 #3865 is 9629.
- **9613 stays with PMO-07 #3872.** PMO-06 #3873 is 9648.
- **9794 stays with PMO-05 #3869.** PMO-09 #3874 is 9649.
- **9614 (this PR) is free** on main (highest migration on main is 9611) and in every sibling
  tree checked, so this PR keeps 9614. Contract 0.15.9614 likewise.
- The wiring endpoint does not depend on the numbers — it probes object names, so a renumber
  changes nothing here. The module table in §3 carries the renumbered values.

## 6. What this PR does not do

- It does not merge, close or edit any other PR (the renumbering plan above is a plan, not an edit).
- It does not rebuild any module: the Report Center, the quorum/approval engines, the what-if
  engine, the capacity plan, the baseline writer and the ERP backend are consumed, not duplicated.
- It does not gate anything on the PMO type: the type is a setting owned by PMO-13, read live
  where a module needs it; the wiring status is the same in every type.
- Tests and SQL are not run here (API-only build, no database, no installed dependencies); CI on
  this PR runs them (`pmo-integration.test.ts`, `PmoIntegrationSettings.test.tsx`).

## Files

- Migration 9614 (+ mirror `db/sql/9614_pmo_integration_wiring.sql`): `pmo_connectors` (registry
  with live probes, reseeded on read/write after a data reset), `pmo_wiring_checks`,
  `pmo_connectors_json()`, `pmo_connector_update_state()` (guarded, audited).
- API `pmo-integration/*`: `GET /pmo-integration/connectors`, `PATCH /pmo-integration/connectors/:key`,
  `GET /pmo-integration/wiring`, `POST /pmo-integration/wiring/verify`, `GET /pmo-integration/error-states`.
- Web: `api/pmoIntegration.ts`, `pages/settings/PmoIntegrationSettings.tsx` (+ test), route
  Settings > Screens > PMO integration, i18n `pmoIntegration.*` (en + ar), mock handlers.
- Contract 0.15.9614: `contracts/openapi.yaml` (5 paths, 7 schemas), `api/schema.d.ts` (hand-updated,
  `gen:api` must confirm in CI), Prisma models `PmoConnector`, `PmoWiringCheck`.
- Docs: this spec, changelog fragment, relations-map entry, data-reset entry, HANDOVER line.


