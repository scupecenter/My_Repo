# Plan: docs refresh for apps/web, docs/plans and docs/specs

Status (checked against main 2026-12-09): 2 of 3 points executed, 1 open.

## Open points (checked 2026-12-09 against main 554222c87aaa)

1. Replace country names in web comments and one plan with generic wording. Missing: docs/plans/2026-11-04-owner-answers-gap.md line 29 still says "official local calendar"; lib/country.ts header comment still names the country (the spec keeps the file, key and zone identifiers on purpose)


Status: built in this PR (comments and Markdown only).

Spec: `docs/plans/specs/docs-refresh-web-plans.md`.

1. Replace country names in web comments and one plan with generic wording.
2. Confirm the diff holds comments and Markdown only (no code token changes).
3. Open as a draft PR; no migration, no behavior change.


## Done (verified 2026-12-09)

| # | point | evidence |
|---|---|---|
| 1 | Confirm the diff holds comments and Markdown only | plan states comments and Markdown only; no code behavior change on main from it |
| 2 | Open as a draft PR; no migration, no behavior change | merged; no migration with this name on main |
