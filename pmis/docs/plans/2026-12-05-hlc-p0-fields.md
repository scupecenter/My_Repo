# Optical fiber (hlc) P0 fields — records review 2026-12-05

Source: the registers best-practice review of 2026-12-05 (`registers-best-practice-review-2026-12-05.md`, section 1.2). The optical fiber register cannot record the route, the test evidence, the network identity or the commercials of a fiber link. This adds the missing fields as data seeds (migration 8037, mirror `db/sql/8037_hlc_p0_fields.sql`). Additive: no table, no contract path, no permission, role or grant change; nothing already recorded changes.

## Fields (register `hlc`)

- **Route and cable** (section Installation and test) — `route_length_km`, `cable_type`, `fiber_count`, `fiber_mode` (list: Single-mode, Multi-mode).
- **Test evidence** — `otdr_loss_db`, `test_report_ref`, `test_evidence_file` (file).
- **Network identity** — `olt_port`, `splitter_ref`.
- **Commercials** — `service_cost`, `service_order_ref` (section Request).
- **`fiber_status` becomes `list:FiberStatus`** — it was a `list` with NULL options (free text) although the spec calls it `list:FiberStatus`. It is now `list_code` on the existing catalogue `FiberStatus` (056: pending and open, `allow_other`), whose seeds are the old Master list — including the two values the spec's scope-conflict rule names (DQ07): No Fiber and Through MW Link — plus the wording already recorded (056 backfilled it). The values are not owner-fixed (Q95; the owner fixes them in Settings), so recorded wording keeps saving.

## Out of scope

The review's other findings are not fields and are not changed here: `internal_fiber_team` as a team/user reference, fault/acceptance detail, and the unenforced date-order rules of spec §3.6.
