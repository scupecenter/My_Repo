# S2: date style, digits and first day of the week

Migration 2774, contract 0.15.2774. Stacked on the org time zone change (#2021).

Three new appearance dimensions: `date_style` (medium, numeric, iso), `digits` (auto, latin, arabic), `week_start` (default, sat, sun, mon).
The organization default is set in Settings > Identity. A personal choice is made in My profile > Appearance. Both use the existing appearance doors, lock and audit.
Defaults keep each screen as it was: `medium`, `auto`, `default`.

No table, no setting key, no permission, no role, no grant. `ui_pref_options()` and `ui_pref_defaults()` are patched in place.

## Coverage
The central helpers (`lib/format.ts`, `lib/time.ts`) and these screens follow the choice: batch review, historical waiver, print sheet, data reset, imports, media viewer, media library, calendar settings, calendar grid.
About 20 ad-hoc `toLocale*String` call sites remain on their own format (dashboard share, site activity, change log, matrix coverage, recycle bin, web push settings, document search index, field, reconciliation, portal, capacity, week cycle, S-curve, number formats). They are a follow-up.
