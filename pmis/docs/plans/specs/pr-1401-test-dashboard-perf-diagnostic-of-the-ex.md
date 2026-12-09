# test(dashboard-perf): diagnostic of the export time (logging only)

Status (checked against main 2026-12-09): 4 of 4 points executed, 0 open.


Spec note for PR #1401, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: test(dashboard-perf): diagnostic of the export time (logging only)
- Base branch: `main`
- Size: 5 files changed, 85 insertions(+), 3 deletions(-)
- Class: Behavior-changing: touches contracts
- Migration: none
- Contract (`contracts/openapi.yaml`): changed
- Strings: unchanged

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- none

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- diagnostic: the parts of the export, per-function time and the plans inside dash_overview (logs only) (`apps/api/test/dashboard-perf.test.ts`)

## Files
Code:
- `contracts/openapi.yaml`
Tests:
- `apps/api/test/dashboard-perf.test.ts`
Docs:
- `docs/changelog-fragments/2026-12-01-dashboard-export-perf-diagnostic.md`
- `docs/reference/relations-map.md`
- `docs/spec/dashboard-export-perf-diagnostic.md`


## Done (verified 2026-12-09)

| # | point | evidence |
|---|---|---|
| 1 | Diagnostic test of the export time (parts, per-function time, plans inside dash_overview), logging only | apps/api/test/dashboard-perf.test.ts |
| 2 | Spec doc docs/spec/dashboard-export-perf-diagnostic.md | file exists on main |
| 3 | Changelog fragment 2026-12-01-dashboard-export-perf-diagnostic.md | file exists on main |
| 4 | Relations-map line and contract note | listed in the spec as files; contract is unchanged in behavior |
