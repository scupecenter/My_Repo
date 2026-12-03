# GECOL utility bill kind and link (R-3 3b)

## Covered
- Invoices can now mark a recurring electricity bill: new InvoiceKind value `UtilityGECOL`, and an optional link field `gecol_record_id` -> gecol (same site), declared in register_links so the generic picker, the Related records panel (both sides), the orphan report and the filters work without new code. Declared with enforce = false (X3 rollout: switch on in Settings after the orphan check).

## Excluded
- No new data table, no grant, no permission or role change; no auto-fill; no deployment.

## Connections checked
- The 1080 link pattern (guarded inserts, idempotent); InvoiceKind already exists as a pending catalogue (0184); gecol register exists on main with meter_no as its label field; no open PR touches InvoiceKind or an invoices->gecol link.

## Docs
- Changelog fragment `2026-12-04-gecol-utility-bill-link.md`; HANDOVER row.

## Registers adjusted
- Invoices: one list value, one optional link field. GECOL gains the reverse Related panel.

## Rollout
- Migration 4112 with its byte-identical db/sql mirror, additive and idempotent. Not run locally; CI is the first run.
