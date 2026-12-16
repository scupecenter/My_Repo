# perf(dashboard): ANALYZE _dtask in dash_build_tasks (carry of #251, migration 4381)

Spec note for PR #2091, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: perf(dashboard): ANALYZE _dtask in dash_build_tasks (carry of #251, migration 4381)
- Base branch: `main`
- Migration: 4381_dash_tasks_analyze
- Contract (`contracts/openapi.yaml`): not changed
- Strings: not changed

## Files
Database:
- `apps/api/prisma/migrations/4381_dash_tasks_analyze/migration.sql`
- `db/sql/4381_dash_tasks_analyze.sql`

## Tests
- `apps/api/test/dash-tasks-analyze-behaviour.test.ts`
- `apps/api/test/dash-tasks-analyze.test.ts`
- `apps/api/test/dashboard-perf.test.ts` — A/B log test: dashboard time with and without `ANALYZE _dtask` (4381), interleaved in one job, logs only, function restored (ported from #1833, its sole unique content)

## Docs
- `docs/changelog-fragments/2026-12-03-dash-tasks-analyze.md`

## Commits (without merges)
- Dash tasks analyze: DB statistics test
- perf(dashboard): ANALYZE _dtask in dash_build_tasks (carry of closed #251, migration 4381)
