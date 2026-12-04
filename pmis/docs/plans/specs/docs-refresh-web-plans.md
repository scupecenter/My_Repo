# Docs refresh: apps/web and docs/plans, docs/specs

Status (checked against main 2026-12-04): not determined. It names too few identifiers or paths to check in code (only 1 or 2, found); read the code for the current behavior.

Comments and docs only. No code path, string shown to a user, header, key, migration, grant or test changes.

## Scope

- Comments in `apps/web/src` that named the country (site map outline, week cycle, mock coordinates) say "the country" or "regional" instead.
- `docs/plans/2026-11-04-owner-answers-gap.md`: "Libyan calendar" and "Libyan public holidays" say "national".

## Left as is on purpose

- Product identifiers: the `Africa/Tripoli` time zone value, register keys (`gecol`, `hlc`), the `X-PMIS-Live` header, `PMIS_*` environment names, the bundled outline file `lib/libya.ts`, the `outside_libya` i18n key and map texts, and synthetic mock names. Renaming them changes behavior or data and needs its own PR.
- Historical plan files that quote real register names and counts as source facts.
