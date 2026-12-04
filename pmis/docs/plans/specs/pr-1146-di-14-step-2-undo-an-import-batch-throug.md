# DI-14 step 2: undo an import batch through the existing flows

Spec note for PR #1146, extracted from the diff against its base branch (`feat/di14-undo-plan`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: DI-14 step 2: undo an import batch through the existing flows
- Base branch: `feat/di14-undo-plan`
- Size: 11 files changed, 178 insertions(+), 16 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts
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
- import batch undo action (`apps/api/test/import-undo-action.test.ts`)
- needs a reason, and an unknown or malformed batch is not found (`apps/api/test/import-undo-action.test.ts`)
- useUndoImportBatch (`apps/web/src/pages/importUndoAction.test.tsx`)
- fails for an unknown batch (`apps/web/src/pages/importUndoAction.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/src/templates/import-undo.service.ts`
- `apps/api/src/templates/templates.controller.ts`
- `apps/web/src/api/registers.ts`
- `apps/web/src/api/schema.d.ts`
- `contracts/openapi.yaml`
Tests:
- `apps/api/test/import-undo-action.test.ts`
- `apps/web/src/pages/importUndoAction.test.tsx`
- `apps/web/src/pages/localSignIn.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-03-pr-1146.md`
