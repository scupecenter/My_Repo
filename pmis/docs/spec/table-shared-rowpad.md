# Tables: one row padding for every grid (N-121)

Status (checked against main 2026-12-04): built, code found: `apps/web/src/components/rowPadShared.test.tsx`.

- `WideTable` (Site Master and the other wide grids) drew its own padding from the density (py-0.5, py-1, py-1.5). It now uses `rowPad(density)` of `TableKit` (compact py-1, normal py-2, comfortable py-3), like the other tables. When a screen passes no density the wide table uses comfortable, as before.
- `DocumentsGrid` had fixed padding. Its row header and status cells now use `rowPad` with the density of Settings > Display (Screens > Tables), so a person who chose compact gets compact rows there too.
- No new setting, no API, no migration. Rows are a little taller in normal and comfortable density than before, because rowPad is the standard scale.
- Tests: `components/rowPadShared.test.tsx`.
