# Assignment-copy and import-note caps as operational limits (migration 4012, contract 0.15.4012)

Owner decision 2026-12-04 (hardcoded-constants sweep): two more caps join Settings > Security > Limits (`ops.limits`). Defaults are the old values.

- `assignments.max_copy_rows` (1000, 100..10000): live assignments read in one assignment copy. The bound only stops a runaway read; a person never has this many live assignments.
- `master_import.note_cells` (25, 5..200): noted cells the master import lists for one sheet in its answer.

Edit path is the existing `PUT /settings/ops-limits` (System Admin, reason, If-Match, step-up, audit `ops_limits_update`). No table, key or route. Not run locally: API tests (no PostgreSQL in the sandbox); CI runs them.
