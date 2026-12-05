# Colour vision option and print polish (R2-4, migration 0991)

## Requirement
A colour-blind safe option for the status colours, and cleaner printing.

## Built
- `colour_vision` ('standard', 'safe'; default 'standard' = today's colours) joins the existing appearance dimensions in `ui_pref_options()` and `ui_pref_defaults()` (migration 0991, mirror `db/sql/991_colour_vision.sql`). The existing sanitizer, audited personal door, organization default and admin personal-choice lock cover it; no table, column, permission, role or grant change.
- Profile and Settings > Identity list the new choice. With "safe", Done is blue and Open is violet; Late red and Wait amber stay (`apps/web/src/lib/appearance.ts`, `styles/appearance.css`).
- Print block in `styles/index.css`: no shadows, chips keep a border, table headers repeat on each page, rows do not split, outside link addresses print.
- OpenAPI history bullet 0.15.991 (additive).

## Tests
`apps/web/src/lib/appearance.test.ts`, `apps/api/test/ui-identity.test.ts`. API tests need PostgreSQL.
