# D33: Change Ready and ITP Ready, and the Quality Blocking flag

D33 (the rebuild decisions list): Change Ticket ID, ITP Plan Ref, ITP Release Date and ITP Approved By are deleted from Readiness & Handover (done); Change Ready is calculated from Change Control and ITP Ready from Quality Inspections (all Hold points of the site released). The audit found the two calculations missing, and the Dashboard health factor I (migration 0039) reading a Quality `blocking` value that nothing writes.

## What changes (migration 5133, mirror `db/sql/5133_readiness_controls_quality_blocking.sql`)
- `readiness_controls(uuid[])` (SECURITY DEFINER, STABLE, executable by the app role): for readiness records the caller may read it answers `change_ready` and `itp_ready` with the counts behind them. Computed on read, nothing stored.
  - Change Ready: no Change Control record of the site in entry, in review or in approval; for a Hot Swap or Cold Swap site also the latest approved Cutover Window / Cutover Rollback of the site is a Cutover Window (the "Cutover Window -> Readiness D" link of the spec).
  - ITP Ready: every current, non-voided Quality record of the site with Point Type Hold has a Closed / Released Date or result N/A. A site with no Hold point has none open, so it is ready.
- `quality_is_blocking(data, record_type, state)`: the RG-QI rule: an unreleased Hold point, an NCR not closed, an open Major or Critical snag, or a snag with a blank severity (DQ22) blocks; closed, N/A and voided records never block.
- `dash_sec_health()` is patched in place (anchored, idempotent, owner and rights untouched): the factor-I predicate calls `quality_is_blocking` instead of reading `data ->> 'blocking'`. No data is rewritten, so old and new records count alike.
- API: the readiness records of `GET /registers/readiness_handover/records` carry `derived.change_ready` and `derived.itp_ready`. Web: a "Calculated controls" section (grey, read only) in the record view. Contract: description of `RegisterRecord.derived`.

## Not changed
No table, column, trigger (budget unchanged), grant widening, role, permission or RLS. The closure rule (no blocking Quality record) and the other readiness calculations are separate.

## Choice to confirm
A site with no Hold point reads ITP Ready = Yes (nothing is unreleased). If the owner wants "at least one Hold point must exist", it is one condition in `readiness_controls`.

## Tests
`readiness-controls.test.ts`: the blocking rule over all record types, ITP Ready with zero, released and open Hold points, Change Ready with a change in flight, and on a Hot Swap site with and without an approved Cutover Window and after a Cutover Rollback.
