# PR 2180: Data reset: mark import batches as test data and narrow a reset to them (migration 4037, contract 0.15.4037)

Status: built in this draft PR (branch `feat/data-reset-test-data`). CI is the gate; the writer of this note ran nothing locally.
Type: Behavior change (API and/or web code).

## What it does
- test(data-reset): non-null row access under noUncheckedIndexedAccess
- Data reset: mark import batches as test data and narrow a reset to them (migration 4037, contract 0.15.4037)

## Where it changes
Web screens and components:
- `apps/web/src/pages/settings/DataReset.tsx`

API code:
- `apps/api/src/settings/data-reset.controller.ts`
- `apps/api/src/settings/data-reset.service.ts`

Migrations:
- `apps/api/prisma/migrations/4037_data_reset_test_batches/migration.sql`
- `db/sql/4037_data_reset_test_batches.sql`

## Contract and settings
Routes added to the contract: `/settings/data-reset/import-batches/{batch_id}/test`.
Setting or catalogue keys seen in the diff: `dr.narrow_batch_meta`, `dr.test_badge`, `dr.test_mark`, `dr.test_mark_note`, `dr.test_mark_title`, `dr.test_none`, `dr.test_only`, `dr.test_only_hint`.

## Language
New EN keys: 10. New AR keys: 10.

## Tests
- `apps/api/test/settings-data-reset.test.ts`
- `apps/web/src/pages/dataReset.test.tsx`
- `apps/web/src/pages/localSignIn.test.tsx`

## Not covered
Owner decisions and defaults are those in the code and the PR description. Nothing here replaces CI.
