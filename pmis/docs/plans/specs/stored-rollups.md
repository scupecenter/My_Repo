# Stored roll-up values (LH-7, R3-22)

Problem: a record could show what the records linked to it add up to only by opening each one. Nothing was kept that a list could later sort or filter on.

Design (migration 1192, additive, no change to any permission, policy or grant of a role):
- `rollup_defs`: one row per roll-up (code, EN and AR name, host register, source register, link field, function, field read, states counted, active, order, version). The link field must be a declared `register_links` row of the source register; the host register is the target of that link. Functions: count, sum, min, max, latest, percent approved.
- `rollup_values`: the stored value per definition and host record, with `computed_at` and the number of linked records.
- `rollup_events`: the dirty queue (one row per host and definition). A light AFTER trigger on `register_records` queues the old and the new link target of a changed source record. `rollup_refresh()` recomputes the queued hosts; it runs in the hourly job tick (same lock and transaction as the notification policy tick), and `rollup_values_for()` refreshes the queued hosts it is asked about, so a shown value is never behind a known change.
- Reading: `RegisterRecord.derived[code]` = `{rollup, name_en, name_ar, value, source_count, computed_at}`, shown in the record drawer with its time. Only for a host the caller may read (region rule) and only when the caller holds the view right of the source register for all regions; otherwise `{rollup, withheld: true}`. An aggregate never tells more than the caller may see.
- Writing: `PUT /settings/rollups/{code}` through `admin_save_rollup_def` (admin.settings edit for all regions, reason, If-Match, audited `rollup_def_create` / `rollup_def_update`). A save recomputes the stored values.
- Settings: Registers > Roll-ups (EN and AR). The three tables are not readable or writable by the app role; the data reset keeps them (`data_reset_plan` entry).

Rollout: applies to every register that has a declared link (any register can host a roll-up; a roll-up is configured, none is seeded). Does not apply to: links that are not register link fields (other link sources get roll-ups when they have a declared field), and sensitive values, which stay view-only (see LH-14).
Follow-ups named: show a roll-up as a list column, sort and filter on it, and export it (the values are stored for this); a roll-up over several links at once.

## List column, sort, filter, export (migration 1198)
- Column `r:<code>` in the register list (hidden by default). Value from `derived[code].value`; empty when there is none or it is withheld.
- Sort `sort=rollup:<code>` / `-rollup:<code>`: the queue is drained first, hosts with no value come last, the cursor is an offset.
- Filter field `rollup:<code>`: number (count, sum, percent_done) or text (min, max, latest). Offered only when the roll-up is not withheld for the caller.
- Export: view export column `rollup:<code>` and the selected-rows CSV. A withheld value is written empty.
- Rule unchanged: no view right of the source register for all regions, no value, no field, no column.

