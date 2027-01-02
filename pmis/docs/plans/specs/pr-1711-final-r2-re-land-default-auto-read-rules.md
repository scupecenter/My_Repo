# FINAL-R2 re-land: default auto-read rules (of #1245, migration 1760)

Spec note for PR #1711, extracted from the diff against its base branch (`feat/l1-link-derive-reland`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: FINAL-R2 re-land: default auto-read rules (of #1245, migration 1760)
- Base branch: `feat/l1-link-derive-reland`
- Size: 8 files changed, 138 insertions(+), 2 deletions(-)
- Class: Behavior-changing: touches apps/api, contracts, db
- Migration: 1760_auto_read_rule_seeds.sql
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
- auto-read rule seeds (FINAL-R2) (`apps/api/test/auto-read-seeds.test.ts`)
- loads the six default rules and the door reads the picked order (`apps/api/test/auto-read-seeds.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1760_auto_read_rule_seeds/migration.sql`
- `apps/api/src/app.module.ts`
- `contracts/openapi.yaml`
- `db/sql/1760_auto_read_rule_seeds.sql`
Tests:
- `apps/api/test/auto-read-seeds.test.ts`
Docs:
- `docs/changelog-fragments/2026-12-03-final-r2-autoread-seeds.md`
