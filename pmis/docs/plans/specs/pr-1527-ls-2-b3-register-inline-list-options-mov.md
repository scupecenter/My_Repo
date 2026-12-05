# LS-2 B3: register inline list options move to Settings catalogues

Spec note for PR #1527, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: LS-2 B3: register inline list options move to Settings catalogues
- Base branch: `main`
- Size: 9 files changed, 201 insertions(+), 3 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1419_register_inline_list_catalogues.sql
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
- the fixed lists of the register inline options (1419, audit B3): seeded, critical, and their codes cannot be added, removed or deactivated (`apps/api/test/ui-features.test.ts`)
- settings lists: the register inline options are Settings lists (${locale}) (`apps/web/e2e/register-inline-lists.spec.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1419_register_inline_list_catalogues/migration.sql`
- `apps/web/src/mocks/handlers.lists.ts`
- `contracts/openapi.yaml`
- `db/sql/1419_register_inline_list_catalogues.sql`
Tests:
- `apps/api/test/ui-features.test.ts`
- `apps/web/e2e/register-inline-lists.spec.ts`
Docs:
- `docs/changelog-fragments/2026-12-01-register-inline-list-catalogues.md`
