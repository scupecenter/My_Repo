# Spare parts and material reconciliation (999726)

## Scope

Contractual spare parts live inside the one Warehouse. There is no parallel
spare register, stock copy, dashboard or custody engine. Physical stock stays
derived from posted Warehouse movements, site quantities, serials and lots.

## Model

- `warehouse_items` gains spare identity: `is_spare`, part number,
  criticality, minimum/maximum stock, reorder point and lead time. Existing
  items remain non-spare until an administrator classifies them.
- `contract_boq` gains material class, contract, site and discipline. Existing
  BOQ lines remain unclassified.
- `warehouse_spare_allocations` records the contractual quantity for one item,
  `pmo_contracts` contract, Site Hub site/project, discipline
  (`CW|TE|POWER|FIBER|FULL_SITE`) and owning unit (`DELIVERY|OM`), with
  reserved, consumed, returned and damaged quantities. Remaining and available
  quantities are derived in the read door.
- `warehouse_spare_transfers` is append-only custody history. A partial
  accepted quantity moves to the receiving unit; the rejected or untransferred
  remainder stays with the original unit. Every transfer carries
  `PAC|HOTO|FAC|LEGACY_HOTO_BACKFILL`, a signed reference and a reason.
- `warehouse_material_reconciliations` and its lines freeze an immutable final
  snapshot. Live reconciliation derives BOQ, ordered, received, issued,
  returned, installed, consumed, damaged, on-hand, spare allocated, spare
  remaining, variance and flags from existing records.

## Settings and doors

Setting `om.spare_parts` is off by default. While off, allocation,
consumption, transfer and finalization fail closed; reads report
`enabled=false`. A System Admin changes it with reason, step-up and If-Match
through `admin_save_om_spare_parts`; the setting is guarded and audited.

All writes run through SECURITY DEFINER doors. The app roles receive EXECUTE
only, never table grants. The four new tables use ENABLE + FORCE RLS with a
definer-only policy and restrictive project isolation where site-bound.
Warehouse region/project scope is checked in every door, including shared
platform reads through the API. Audit uses `log_audit_write`; events use the
existing Outbox (`automation_emit_event`), so notifications, reports, exports,
search, automation and integrations consume the same scoped events without an
O&M copy.

## API and screen

- `GET|PUT /warehouse/spare-parts/settings`
- `GET|POST /warehouse/spare-parts/allocations`
- `PATCH /warehouse/spare-parts/allocations/{id}`
- `POST /warehouse/spare-parts/allocations/{id}/consume`
- `POST /warehouse/spare-parts/allocations/{id}/transfer-custody`
- `GET /warehouse/material-reconciliation`
- `POST /warehouse/material-reconciliation/finalize`

The existing Warehouse Flow tab shows spare custody, remaining quantity,
low-stock state, custody transfer, reconciliation rows, variance and snapshot
finalization in Arabic and English.

## Acceptance checks

- Off by default; non-spare item refused.
- Outsider without Warehouse/project scope refused.
- Over-consumption refused.
- Partial PAC transfer moves only the accepted quantity to OM; the remainder
  stays DELIVERY.
- Transfer history and finalized reconciliation are immutable.
- Direct app-role table writes are refused; FORCE RLS remains on.
