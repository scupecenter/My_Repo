# The grid-power register reads pr_no and contractor from the order (FINAL-R3)

Migration 4832 (mirror `db/sql/4832_gecol_read_from_order.sql`), stacked on 1080 (`gecol.procurement_record_id`). Additive: no table, no grant, no permission change, nothing deleted.

Problem: Grid-power rows type the PR number and the contractor by hand although both sit on the procurement order (double entry, decGREL item 3).

Change: the two seeded derive rules (0363) read from the linked order first and keep the same-site fallback, and the typed fields gecol.pr_no / gecol.contractor become derived (read-only in the record fields answer, 0019). Stored values stay; the shown value comes from the derive output (0.15.90 screens).

Reuses: the derive engine (0363), the read_only flag (0019), the 1080 link. No new mechanism.

Rollout: applies to gecol only; hlc, car_dispatcher, financial_advances, warehouse, quality and issues already read through their own rules, unchanged. Does not apply to rows with no linked and no same-site order (nothing shown, as today).
