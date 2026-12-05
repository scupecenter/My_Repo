# T-3: derived dates filled by the server (folded into the computed host)

Date: 2026-12-05. Owner: Registers agent. Status: draft PR; auditor verifies.

## Why

Item 14 of the joint review (automatic-derivation mandate) added Warranty / DLP End Date and Tools & Equipment
Next Due Date as *derived* dates (migration 1531, client helper `apps/web/src/lib/derivedDates.ts`). The derivation
ran only in the open form, so records written any other way — import, master-import, API tokens, bulk / range edit,
Excel paste — kept the dates empty, while the calendar feed (1444), the expiry radar and the `dlp_ending` alert read
them. This change moves the same rule into the server so every write path derives the same dates. The register save
trigger budget (49) is full and the cap is never raised, so the rule is folded into `reg_computed_apply()` (the
derived-fields host behind `register_records_computed`), the way 1369 folded the auto numbers: no new trigger.

## What

- New migration `4125_derived_dates_trigger` (byte-identical mirror `db/sql/4125_derived_dates_trigger.sql`):
  - Patches `public.reg_computed_apply()` in place (anchored, idempotent): the derivation runs at the top of the
    host, only for `register_key IN ('warranty_dlp','tools_equipment')`. The host already fires BEFORE INSERT OR
    UPDATE OF data, the same events the rule needs.
  - Reads the flags straight from `settings.value->'sections'->'derived_dates'` (1531). It does not call
    `ui_features_json()` because that raises when there is no request actor (imports, tokens).
  - `warranty_end` on: `end_date = start_date + months` (months whole, 0..1200, PostgreSQL clamps to the month end,
    matching the client's `addMonths`). Invalid or missing inputs derive nothing.
  - `equipment_next_due` on: `next_due_date = last_checked_date + equipment_interval_months` (default 12, 1..120).
  - Fill rule identical to the client: fill only an empty target, or one that still holds the value derived from the
    previous inputs ("previously derived" = stored target equals the derivation of the OLD row; no marker stored).
    A typed date always wins.
- Client helper untouched: the open form keeps its live preview; server and client apply the same rule.
- New test `apps/api/test/derived-dates-trigger.test.ts`: flags off (default) fill nothing; End Date on create with
  the 31 Jan + 1 month → Feb clamp; typed dates win; a previously derived date follows edited inputs until someone
  types over it; Next Due Date at the default 12 and a configured 6 months; out-of-range / missing inputs derive
  nothing.

## Gates

Both flags ship OFF by default (1531), so the rule is inert until Settings switches them on. Additive only: one
in-place function patch, no new trigger; no table, column, grant, permission or reader change. Migration applied by the normal
runner; no existing data is rewritten here (a backfill is a separate decision).
