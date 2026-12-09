# PR 2810 plan: fix(web): wide tables in custom factors and site compare scroll inside their own box at 390px

Status (checked against main 2026-12-09): 3 of 3 points executed, 0 open.


Spec: docs/plans/specs/pr-2810-mobile-table-scroll-wrap.md

1. Land the changes listed in the spec as one draft PR.
2. CI is the check (typecheck, API and web tests, DB security cases where present). Merge waits for green CI.
3. Reviewer reads the commit list in the spec and the diff.

Rollback: revert the PR; migrations in it are numbered and idempotent where noted in the code.


## Done (verified 2026-12-09)

| # | point | evidence |
|---|---|---|
| 1 | Wide tables in custom factors scroll inside their own box at 390px | components/CustomFactorsSettings.tsx line 41 overflow-x-auto wrapper |
| 2 | Wide tables in site compare scroll inside their own box | components/SiteCompare.tsx lines 63 and 69 overflow-x-auto |
| 3 | Test tableScrollWrap.test.ts | apps/web/src/components/tableScrollWrap.test.ts |
