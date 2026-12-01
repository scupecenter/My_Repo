# GECOL reads the order's PR number and the contractor from the order (FINAL-R3)

Migration 1090 (mirror `db/sql/1090_gecol_read_from_order.sql`), stacked on 1080 (`gecol.procurement_record_id`). Additive: no table, no grant, no permission change, nothing deleted.

Problem: GECOL rows type the PR number and the contractor by hand although both sit on the procurement order (double entry, decGREL item 3).

Change: the two seeded derive rules (0363) read from the linked order first and keep the same-site fallback, and the typed field gecol.contractor becomes derived (read-only in the record fields answer, 0019; a typed value is refused with 422 field_read_only; imports skip it because derived columns are grey and never read). Stored values stay; the shown value comes from the derive output (0.15.90 screens).

Reuses: the derive engine (0363), the read_only flag (0019), the 1080 link. No new mechanism.

Rollout: applies to gecol only; hlc, car_dispatcher, financial_advances, warehouse, quality and issues already read through their own rules, unchanged. Does not apply to rows with no linked and no same-site order (nothing shown, as today).

Exception: gecol.pr_no stays typed. It is the GECOL request's own required number (its duplicate warning is wired to it), a different number from the order's PR number, which shows beside it read-only as `procurement_pr_no` (0363). Making it read-only would stop a GECOL request being created before an order is linked.
