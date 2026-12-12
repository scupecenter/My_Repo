# SUP-64: delete door for custom registers (migration 2003)

Spec note for PR #1902, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: SUP-64: delete door for custom registers (migration 2003)
- Base branch: `main`
- Size: 8 files changed, 192 insertions(+), 6 deletions(-)
- Class: Behavior-changing: touches apps/api, db
- Migration: 2030_custom_register_delete.sql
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
- none

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/2030_custom_register_delete/migration.sql`
- `db/sql/2030_custom_register_delete.sql`
Tests:
- `apps/api/test/custom-registers.test.ts`
- `apps/api/test/helpers.ts`
- `apps/api/test/upload-policy.test.ts`
Docs:
- `docs/changelog-fragments/2026-12-02-custom-register-delete.md`
