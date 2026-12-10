# Grid power utility bill kind and link (R-3 3b)

## Covered
- Invoices can now mark a recurring electricity bill: new InvoiceKind value `UtilityGRID_POWER`, and an optional link field `grid_power_record_id` -> grid_power (same site), declared in register_links so the generic picker, the Related records panel (both sides), the orphan report and the filters work without new code. Declared with enforce = false (X3 rollout: switch on in Settings after the orphan check).

## Excluded
- No new data table, no grant, no permission or role change; no auto-fill; no deployment.

## Connections checked
- The 1080 link pattern (guarded inserts, idempotent); InvoiceKind already exists as a pending catalogue (0184); the grid_power register exists with meter_no as its label field; stacked on the 7500/7501 generic register rename (PR #2836), so the migration is numbered 7502 to run after the rename on every install (an earlier 4112 would run before it and insert rows the rename never sees). No open PR touches InvoiceKind or an invoices->grid_power link.

## Docs
- Changelog fragment `2026-12-04-grid-power-utility-bill-link.md`; HANDOVER row.

## Registers adjusted
- Invoices: one list value, one optional link field. Grid power gains the reverse Related panel.

## Rollout
- Migration 7502 with its byte-identical db/sql mirror, additive and idempotent. Merges only after #2836. Not run locally; CI is the first run.
