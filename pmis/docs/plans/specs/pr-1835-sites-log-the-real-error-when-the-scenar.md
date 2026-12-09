# Sites: log the real error when the scenario-rule probe fails (re-land of #543, migration 1963)

Spec note for PR #1835, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Sites: log the real error when the scenario-rule probe fails (re-land of #543, migration 1963)
- Base branch: `main`
- Size: 7 files changed, 79 insertions(+)
- Class: Behavior-changing: touches apps/api, contracts, db
- Migration: 1963_site_new_probe_log.sql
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
- 1963 site_new probe log (`apps/api/test/site-new-probe-log.test.ts`)
- the db/sql mirror is byte-identical to the prisma migration (`apps/api/test/site-new-probe-log.test.ts`)
- adds the RAISE LOG diagnostic with SQLSTATE and SQLERRM to the probe branch (`apps/api/test/site-new-probe-log.test.ts`)
- is idempotent: asserts the old text exactly once or the new line already present (`apps/api/test/site-new-probe-log.test.ts`)
- creates no table and grants nothing (`apps/api/test/site-new-probe-log.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1963_site_new_probe_log/migration.sql`
- `contracts/openapi.yaml`
- `db/sql/1963_site_new_probe_log.sql`
Tests:
- `apps/api/test/site-new-probe-log.test.ts`
Docs:
- `docs/changelog-fragments/2026-12-02-site-new-probe-log.md`
- `docs/ops/deploy-and-migrations.md`
