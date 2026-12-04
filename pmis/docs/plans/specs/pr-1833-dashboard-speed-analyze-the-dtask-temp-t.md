# Dashboard speed: ANALYZE the _dtask temp table in dash_build_tasks (re-land of #251, migration 1960)

Spec note for PR #1833, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: Dashboard speed: ANALYZE the _dtask temp table in dash_build_tasks (re-land of #251, migration 1960)
- Base branch: `main`
- Migration: 1960_dash_tasks_analyze

## Files
- `HANDOVER.md`
- `apps/api/prisma/migrations/1960_dash_tasks_analyze/migration.sql`
- `db/sql/1960_dash_tasks_analyze.sql`
## Tests
- `apps/api/test/dashboard-perf.test.ts`
## Docs
- `docs/changelog-fragments/2026-12-02-dash-tasks-analyze.md`
