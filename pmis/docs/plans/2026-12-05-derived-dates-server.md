# G7: derived dates on the server (migration 4215)

Gap: the two rules of `ui.features.derived_dates` ran only in the web form, so imports, API tokens, bulk edits and paste left `end_date` / `next_due_date` empty.

Change: `reg_computed_apply()` (trigger `register_records_computed`) is patched in place, anchored on its BEGIN, to call `derived_dates_apply(register, new, old)`.
No new trigger (trigger budget unchanged), no table, no setting, no grant. Flags are the existing `warranty_end`, `equipment_next_due`, `equipment_interval_months`; all stay OFF by default (turning them on is the owner's call).

Rules: warranty_dlp.end_date = start_date + months; tools_equipment.next_due_date = last_checked_date + interval months. Month-end clamp. The target is filled only when empty or equal to the value the rule gave for the previous inputs (so changing the inputs re-derives, a typed value stays).

Tests: static shape test (`apps/api/test/derived-dates-server.test.ts`); SQL run on PG16 (clamp, leap year, bad inputs, flag off, typed kept, re-derive, other register untouched, insert and update through the real trigger).
