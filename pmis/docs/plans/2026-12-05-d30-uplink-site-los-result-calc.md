# D30: Uplink Site and LOS Result calculated

Spec (registers-and-streams.md): Master K Uplink Site = calc (the MW Far-end Site, D30); RF & Design AL LOS Result = calc (MW LOS Check of the Selected Acquisition candidate, D30); As-Built AV MW Uplink Site = calc. The audit found none of them derived.

## What changes (migration 5134, mirror `db/sql/5134_rf_uplink_los_calc.sql`)
- `rf_design_calc(uuid[])` (SECURITY DEFINER, STABLE, executable by the app role): for RF & Design and As-Built records the caller may read it answers `uplink_site` and `los_result`. Computed on read, nothing stored.
  - RF & Design: `uplink_site` is its MW Far-end Site; `los_result` is the MW LOS Check of the Selected (Yes) candidate of the site's Acquisition (current, not voided), null while none is selected.
  - As-Built: `uplink_site` is the far-end of the current approved RF & Design of the site. Empty and N/A read as none.
- `p4a_feed_rf()` patched in place (anchored, idempotent, owner and rights untouched): the approved RF & Design fills `sites.uplink_site` (Master L, read by Issues and Site 360) only while it is empty; a typed value and N/A are never overwritten; the change is audited with the other site-identity changes. One-time fill of the sites that are empty today.
- API: records of rf_design and as_built carry `derived.uplink_site` and `derived.los_result`. Web: a grey read-only "Calculated from other registers" section (en, ar). Contract: description of `RegisterRecord.derived`.

## Not changed
No table, column, trigger (budget unchanged), grant widening, role, permission or RLS. The manual edit of the Master Uplink Site stays possible and wins once set.

## Tests
`rf-uplink-los-calc.test.ts`: far-end read for RF & Design and As-Built, N/A as none, LOS from the selected candidate only, none without one, and the feed filling an empty Uplink Site while keeping a typed one.
