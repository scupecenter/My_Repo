# Docs refresh: apps/web and docs/plans, docs/specs

Status (checked against main 2026-12-09): 1 of 3 points executed, 2 open.

## Open points (checked 2026-12-09 against main 554222c87aaa)

- Comments in apps/web/src name no country: generated schema.d.ts comments still name the country (lines 16757, 26117)
- Plan owner-answers-gap says "national" instead of the country adjective: docs/plans/2026-11-04-owner-answers-gap.md line 29 still uses it


Comments and docs only. No code path, string shown to a user, header, key, migration, grant or test changes.

## Scope

- Comments in `apps/web/src` that named the country (site map outline, week cycle, mock coordinates) say "the country" or "regional" instead.
- `docs/plans/2026-11-04-owner-answers-gap.md`: the calendar and public-holiday lines say "national".

## Left as is on purpose

- Product identifiers: the `the site time zone` time zone value, register keys (`utility`, `hlc`), the `X-PMIS-Live` header, `PMIS_*` environment names, the bundled outline file, the outside-area i18n key and map texts, and synthetic mock names. Renaming them changes behavior or data and needs its own PR.
- Historical plan files that quote real register names and counts as source facts.

## Done (verified 2026-12-09)

- Product identifiers left as is on purpose: unchanged by design
