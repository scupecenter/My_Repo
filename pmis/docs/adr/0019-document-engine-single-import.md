# ADR 0019: One master import, engine jobs carry their actions

Status: accepted (DOM-27, 2026-12-31)

## Decision

`/data-hub/master-import` stays the single import for master data. The
document engine `master-imports` routes are the job-list face of that same
door (upload, preview, diffs, apply over the same master-import runs), not
a second import path. Engine `imports` remain register-template
values-only batches, a different purpose with its own approval and
rollback.

Approval and rollback of engine jobs live in the job list on
Data hub > Document engine: Submit, Approve, Reject, Roll back and
Download appear per job kind and stage, with upload, preview, diffs,
apply, export start/list and mapping/cleanup preview on the same screen.
Every `/document-engine` route therefore has a UI caller; no route stays
without use and none is removed. The proof is recorded in
`document_engine_route_fates` (migration 202612312603) and served at
`GET /document-engine/route-fates`.

## Consequences

- No new import path may be added beside master-import and the register
  template batches.
- A new engine route must land with its job-list action and a route-fate
  row in the same change, or it does not land.
