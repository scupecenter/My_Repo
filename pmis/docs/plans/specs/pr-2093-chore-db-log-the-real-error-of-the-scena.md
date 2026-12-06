# chore(db): log the real error of the scenario-rule probe (carry of #543, migration 4382)

Spec note for PR #2093, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: chore(db): log the real error of the scenario-rule probe (carry of #543, migration 4382)
- Base branch: `main`
- Migration: 4382_site_new_probe_log
- Contract (`contracts/openapi.yaml`): changed
- Strings: not changed

## Files
Database:
- `apps/api/prisma/migrations/4382_site_new_probe_log/migration.sql`
- `db/sql/4382_site_new_probe_log.sql`

## Tests
- `apps/api/test/site-new-probe-log-behaviour.test.ts`
- `apps/api/test/site-new-probe-log.test.ts`

## Docs
- `docs/changelog-fragments/2026-12-03-site-new-probe-log.md`
- `docs/ops/deploy-and-migrations.md`

## Commits (without merges)
- Site new probe log: DB behaviour test
- docs: Arabic changelog fragment for the probe log line (4382)
- chore(db): log the real error of the scenario-rule probe (carry of closed #543, migration 4382)
