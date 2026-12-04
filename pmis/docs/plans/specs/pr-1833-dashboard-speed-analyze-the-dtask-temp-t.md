# Dashboard speed: ANALYZE the _dtask temp table in dash_build_tasks (re-land of #251, migration 1960)

Spec note for PR #1833, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Dashboard speed: ANALYZE the _dtask temp table in dash_build_tasks (re-land of #251, migration 1960)
- Base branch: `main`
- Size: 7 files changed, 142 insertions(+)
- Class: Behavior-changing: touches apps/api, db
- Migration: 1960_dash_tasks_analyze.sql
- Contract (`contracts/openapi.yaml`): unchanged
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
- logs the dashboard time with and without ANALYZE _dtask (1960) (`apps/api/test/dashboard-perf.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1960_dash_tasks_analyze/migration.sql`
- `db/sql/1960_dash_tasks_analyze.sql`
Tests:
- `apps/api/test/dashboard-perf.test.ts`
Docs:
- `docs/changelog-fragments/2026-12-02-dash-tasks-analyze.md`
