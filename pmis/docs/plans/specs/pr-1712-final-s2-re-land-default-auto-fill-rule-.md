# FINAL-S2 re-land: default auto-fill rule set loaded and ON (of #1263, migration 1761)

Spec note for PR #1712, extracted from the diff against its base branch (`build/final-r2-autoread-seeds-reland`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: FINAL-S2 re-land: default auto-fill rule set loaded and ON (of #1263, migration 1761)
- Base branch: `build/final-r2-autoread-seeds-reland`
- Size: 8 files changed, 212 insertions(+), 2 deletions(-)
- Class: Behavior-changing: touches apps/api, contracts, db
- Migration: 1761_autofill_rule_seeds.sql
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
- auto-fill rule seeds (FINAL-S2) (`apps/api/test/auto-fill-seeds.test.ts`)
- loads the extension-booking and top-up rules, ON, next to the first set (`apps/api/test/auto-fill-seeds.test.ts`)
- the door reads the parent booking for an extension (`apps/api/test/auto-fill-seeds.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1761_autofill_rule_seeds/migration.sql`
- `apps/api/src/app.module.ts`
- `contracts/openapi.yaml`
- `db/sql/1761_autofill_rule_seeds.sql`
Tests:
- `apps/api/test/auto-fill-seeds.test.ts`
Docs:
- `docs/changelog-fragments/2026-12-03-final-s2-autofill-seeds.md`
