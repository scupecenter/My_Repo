# Register menu counters, new since your last visit (ENG-17, migration 1459, contract 0.15.1459)

Status: built (migration 1459 `register_seen`, mirror `db/sql/202701021405_register_seen.sql`).

Each register in the side menu shows how many of its records changed since the person last opened it; a folded group shows the sum of its registers. Opening a register resets its counter.

- Personal table `register_seen(user_id, register_key, seen_at)`: RLS own rows only, SELECT only for `pmis_app`, written only by the definer function `reg_mark_seen(text)`, and only when the caller may read that register.
- `GET /registers/new-counts` counts current non-voided records changed after the marker under the caller's own rights and region scope; no marker means 0, so there is no first-day flood.
- `POST /registers/{key}/seen` marks the register opened.
- Web: badges on register items (the existing personal `badge_style` applies: number, dot or hidden), folded groups sum their registers. Settings > Screens > Interface `nav_counts` (`enabled`, OFF by default).
- `register_seen` is on the data-reset KEEP list. No new permission.
- Known limit: `register_records` has no `updated_by`, so a person's own edit raises their own counter after they leave the page.

Tests: `apps/api/test/register-new-counts.test.ts`, `apps/web/src/components/navCounts.test.tsx`.
