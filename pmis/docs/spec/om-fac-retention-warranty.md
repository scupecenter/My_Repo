# O&M FAC, retention and warranty routing (pack 7/8, migration 999737)

## Scope

This carrier closes the financial end of the approved O&M lifecycle without a
parallel contract, warranty, finance or O&M engine:

- `contract_id` remains `pmo_contracts.id`.
- Warranty remains the existing `warranty_dlp` register.
- Payment/IPC remains the existing Finance Hub / Invoices flow from 999997.
- Site Hub rows and `project_id` never move.
- AI/Ask remains proposal-only with hard `can_execute=false`.

## Settings

`om.fac` in `settings_registry`, off by default:

- `enabled`
- `require_zero_critical_snags` (default true)
- `auto_route_dlp_fault_to_contractor` (default true)
- `default_retention_pct`
- `cost_class_rules.warranty` (default `OPEX`)
- `cost_class_rules.post_warranty` (default `OPEX`)
- `cost_class_rules.capital_replacement` (default `CAPEX`)

Saving uses the existing settings door with reason, step-up and audit policy.

## FAC and retention sequence

1. O&M technical recommendation: `om_fac_recommend(contract, reason, exception_ref)`.
   Requires `warranty_dlp` approve permission or System Admin, project
   visibility, an active contract state, and zero open critical quality snags
   unless a steering exception reference is supplied.
2. Delivery financial approval: `om_fac_approve(contract, reason)`.
   Requires `invoices` approve permission or System Admin. The recommender
   cannot approve. Approval moves retention from `locked` to `eligible`.
3. Retention release: `om_retention_release(contract, reason)`.
   Requires `invoices` approve permission or System Admin, eligible state,
   and an actor different from the O&M recommender. O&M alone cannot release
   retention. Release moves retention to `released`.

Every step writes `audit_log` and emits through the existing
`automation_emit_event` Outbox intake with a deterministic dedupe key.

## Warranty routing

`om_warranty_fault_route(warranty_entity, fault_date)` reads the current
`warranty_dlp` record:

- Inside DLP and before FAC: route to `EXECUTING_CONTRACTOR`.
- After DLP or after FAC: route to `OM`. The owning unit is derived from
  the route and custody ledger, never stored as free text.
- Capital replacement uses the configured CAPEX rule; ordinary warranty and
  post-warranty faults use the configured OPEX rules unless an admin changes
  them in Settings.
- When enabled and auto-routing is on, one deduped Outbox event is emitted.

The warranty register gains only link/classification fields:
`contract_id`, `discipline`, and `cost_class`.

## API

Finance Hub exposes:

- `GET /finance-hub/fac-retention/:contractId`
- `POST /finance-hub/fac-retention/:contractId/recommend`
- `POST /finance-hub/fac-retention/:contractId/approve`
- `POST /finance-hub/fac-retention/:contractId/release`
- `POST /finance-hub/warranty-fault-route`

## Negative rules

- Disabled settings refuse every FAC/retention transition.
- No O&M recommendation means no Delivery approval.
- Recommender cannot approve FAC or release retention.
- Open critical snags block FAC without a steering exception reference.
- Retention cannot release before eligibility.
- Actors outside the project scope see the contract as not found.
