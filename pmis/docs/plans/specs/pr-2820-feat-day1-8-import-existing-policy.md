# PR 2820: DAY1-8: upload policy for rows that match an existing record (skip/update/create), per register and per upload

Status: built in this draft PR (branch `feat/day1-8-import-existing-policy`). CI is the gate; the writer of this note ran nothing locally.
Type: Behavior change (API and/or web code).

## What it does
- DAY1-8: per-upload choice for rows that match an existing record (upload form, sync + background), falls back to register mode then default
- DAY1-8 follow-up: fix upload 500 (reattach @Injectable above ImportService) and surface counts.skipped in the batch DTO
- DAY1-8: upload policy for rows that match an existing record (skip/update/create), per register and per upload row

## Where it changes
Web screens and components:
- `apps/web/src/components/BatchReview.tsx`
- `apps/web/src/components/TemplateUploadDialog.tsx`
- `apps/web/src/pages/RegisterBatch.tsx`
- `apps/web/src/pages/settings/ExistingRows.tsx`
- `apps/web/src/pages/settings/Settings.tsx`

API code:
- `apps/api/src/app.module.ts`
- `apps/api/src/settings/existing-rows-settings.controller.ts`
- `apps/api/src/settings/existing-rows-settings.service.ts`
- `apps/api/src/templates/import.service.ts`
- `apps/api/src/templates/templates.controller.ts`

Migrations:
- `apps/api/prisma/migrations/4231_import_existing_policy/migration.sql`
- `apps/api/prisma/migrations/4232_import_existing_upload_mode/migration.sql`
- `db/sql/4231_import_existing_policy.sql`
- `db/sql/4232_import_existing_upload_mode.sql`

## Contract and settings
Routes added to the contract: `/import-batches/{batch_id}/rows/{row_id}/action`, `/settings/existing-rows`.
Setting or catalogue keys seen in the diff: `common.save`, `imports.existing_rows`, `pmis.imp_existing`, `settings.audited`.

## Language
New EN keys: 27. New AR keys: 27.

## Tests
- `apps/api/test/import-existing-rows.test.ts`
- `apps/web/src/pages/templates.test.tsx`

## Not covered
Owner decisions and defaults are those in the code and the PR description. Nothing here replaces CI.
