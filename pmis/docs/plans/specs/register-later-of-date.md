# F15 follow-up: computed "later of" date column, source of task A5

Status: built (migration 5145). Builds on F15 (migration 5140, PR 2964).

## The gap
`register_task_sources` takes the task date from one data key. Task A5 (MW LOS survey and link budget, HUB / Terminal only) is dated with the later of two RF & Design dates; the site-creation feed (0155) already uses `greatest()`. One date field cannot say that.

## Choice
No reader is changed. `reg_source_matches`, `reg_complete_task`, `reg_close_task` and the historical feeds (0123, 0124) all read one key, and `register_records` is at its trigger budget. The computed columns of 0095 / 0954 already fill a column in `reg_computed_apply`. This adds one more kind of computed column there:

`register_fields.options = {"later_of": [codes], "when_in": {code: [values]}}` on an active, derived date column.
- `later_of`: the later of those dates. No value unless every one holds a date.
- `when_in`: optional condition, each field equals one of the values (case-insensitive).
- A column without `later_of` behaves exactly as before.

## What the migration does (additive, idempotent)
1. Patches `reg_computed_apply()` in place from its live text (same pattern as 1369): three variables and one block.
2. Patches `register_task_sources_json()` in place so the date picker in Settings > Task source rules also lists such a column.
3. Column `rf_design.a5_later_of_date` (later of `mw_los_survey_date` and `link_budget_date`, site types HUB and Terminal), system column, hidden from lists, filters, templates and exports. The two inputs and `site_type` become system columns.
4. Task source row `rf_design -> A5` on that column, `is_active = false`.

## Settings and permissions
Off by default; the owner turns the A5 rule on in the existing Task source rules screen (reason, If-Match, audit unchanged). No new table, role, permission key or grant.

## Limits
Values appear when a record is next saved (a new version recomputes them); approved records are not rewritten. Defining a new later-of column is a migration; the Register columns screen does not offer it yet.

## Tests
`apps/api/test/register-later-of-date.test.ts`: column and seed row, later date either way, missing input gives no value, removal clears it, HUB / Terminal only and case-insensitive, `reg_source_matches` true when the rule is on, earlier behaviour of `reg_computed_apply` kept and patched once, Settings read patched, migration idempotent.
