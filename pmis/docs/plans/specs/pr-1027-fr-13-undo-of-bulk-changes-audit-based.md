# FR-13: undo of bulk changes, audit based

Spec note for PR #1027, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: FR-13: undo of bulk changes, audit based
- Base branch: `main`
- Size: 20 files changed, 733 insertions(+), 4 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1160_bulk_change_batches.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- POST /:key/bulk-batches (`apps/api/src/registers/registers.controller.ts`)
- GET /:key/bulk-batches (`apps/api/src/registers/registers.controller.ts`)
- POST /:key/bulk-batches/:batch/undo (`apps/api/src/registers/registers.controller.ts`)

## Contract paths added
- /registers/{register_key}/bulk-batches
- /registers/{register_key}/bulk-batches/{batch_id}/undo

## Schema models added
- none

## Settings keys referenced
- none

## Strings added (key names)
- en (4): bulk_batches_title, bulk_batch_edit, bulk_batch_find_replace, bulk_batch_undone
- ar (4): bulk_batches_title, bulk_batch_edit, bulk_batch_find_replace, bulk_batch_undone

## Tests added
- bulk change undo (1160) (`apps/api/test/register-bulk-undo.test.ts`)
- records a batch, lists it, undoes what is unchanged and leaves what changed since, once (`apps/api/test/register-bulk-undo.test.ts`)
- refuses an empty or malformed batch (`apps/api/test/register-bulk-undo.test.ts`)
- a bulk set is kept as a batch and can be undone (`apps/web/src/pages/registerActivityBulk.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1160_bulk_change_batches/migration.sql`
- `apps/api/src/registers/registers.controller.ts`
- `apps/api/src/registers/registers.service.ts`
- `apps/web/src/api/registers.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/FindReplaceDialog.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.registers.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/Register.tsx`
- `contracts/openapi.yaml`
- `db/sql/1160_bulk_change_batches.sql`
Tests:
- `apps/api/test/register-bulk-undo.test.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/registerActivityBulk.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-03-fr13-bulk-undo.md`
- `docs/customer/README.md`
