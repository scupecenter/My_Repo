# Rules keys wired or removed (G-C3, G-C5) — records review 2026-12-05

Migration 4202, mirror `db/sql/4202_rules_keys_wiring.sql`. Ruling applied: wire where a key has a clear consumer, remove only if truly dead.

**G-C3.** `counts_as_purchase_request` (gecol, hlc) and `purchase_request_in` (hlc) were seeded (`018:246-247`, `041:54`) but nothing read them. The live purchase-request logic is the view `v_purchase_requests` (`041:568-585`), which now consults `register_definitions.rules -> 'counts_as_purchase_request'` per branch. Seeded state keeps GECOL counting (true) and stops HLC counting (false, `purchase_request_in: "procurement"` — HLC purchase requests live in the procurement register). Behavior change: the legacy-HLC branch, which listed pre-0042 HLC requests until the site had a scope-HLC procurement order, drops out of the view; the two affected test expectations (`p4c-procurement-hlc.test.ts`, `hlc-procurement.test.ts`) are updated in this PR. Flipping the keys in SQL now changes the view without a migration, which is what the seeds always promised.

**G-C5.** `daily_plan` rules `matrix_only` / `l1` / `l2` (`148:114`) are descriptive metadata with zero readers anywhere (grep across `apps/api`, `apps/web`, `db/sql`; `master_export` on the same row IS read, `075:153`). Truly dead, so removed; every live key stays.
