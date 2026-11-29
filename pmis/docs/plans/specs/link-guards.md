# Link guards (LH-11, R3-26)

Problem: nothing stopped a record from linking to itself, the same record sitting in two link fields, or two records linking to each other where the link means "waits for".

Design (migration 1190, additive, no permission change):
- `link_types` gains `block_self` (default on), `block_duplicate` (default on) and `block_loop` (default off). Edited in Settings > Registers > Link types (reason, If-Match, audited, as the name and order already are).
- `register_link_guard()`: BEFORE trigger on `register_records`, after the enforce check. Entry only, and only for a link value that changed, so old data are never refused later. For every active declared link of the register it refuses with 422 `validation_failed` and one field error each: `link_to_self`, `link_duplicate` (same record in two link fields to the same register), `link_loop` (the target already links back, through declared links, depth 25).
- Loop stays off by default: a two-way pair of fields is legitimate in some registers. An admin switches it on per link type.
- The mirror `record_links` keeps its UNIQUE (type, from, to, source), so a repeat of one field is already impossible.

Rollout: applies to every register with a declared link (the guard reads `register_links`, so a new link gets it with no code). Not applicable: links that are not register fields (no other source exists yet; each new source is a `link_types` row and gets the same switches). Imports reach the same trigger.
Follow-up named: (built, see below) a warning when a link conflicts with `task_source_rules`, and a bulk-link and import-column check (LH-18/LH-19 rows) reuse this guard.

## Follow-up: task-source warning (migration 1197)
Interpretation (please correct): "conflict with task_source_rules" = two current records of one site that are linked to each other and both match a `register_task_sources` row of the same task code while that task is open. Warning only, the link is never refused.
- `link_types.warn_task_source` (default on), edited in Settings > Registers > Link types.
- `link_source_warnings(kind, id, types)`: SECURITY INVOKER read, row security applies; returns task code and a count only, no other record is named. `GET /record-links` carries `source_warnings`.
- Web: `LinkSourceWarning` in the register drawer, above Related.
Rollout: every register with a task source row and a declared link; nothing per register. Not applicable: kinds other than `register_record` (no task source rows exist for them).
