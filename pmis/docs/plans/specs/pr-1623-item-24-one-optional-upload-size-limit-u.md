# Item 24: one optional upload size limit (upload.max_mb) for all uploads (draft)

Spec note for PR #1623, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Item 24: one optional upload size limit (upload.max_mb) for all uploads (draft)
- Base branch: `main`
- Size: 19 files changed, 111 insertions(+), 15 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 202701021434_upload_max_mb.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- upload.max_mb

## Strings added (key names)
- en (3): upload_max_mb, upload_max_mb_hint, unit_mb
- ar (3): upload_max_mb, upload_max_mb_hint, unit_mb

## Tests added
- capUploadBytes (`apps/api/test/upload-cap.test.ts`)
- leaves every cap as it is by default (`apps/api/test/upload-cap.test.ts`)
- lowers a cap above the setting and never raises a cap below it (`apps/api/test/upload-cap.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/202701021434_upload_max_mb/migration.sql`
- `apps/api/src/common/upload-cap.interceptor.ts`
- `apps/api/src/contractors/company-records.controller.ts`
- `apps/api/src/documents/documents.controller.ts`
- `apps/api/src/library/library.controller.ts`
- `apps/api/src/ops/ops-limits.ts`
- `apps/api/src/qc/snags.controller.ts`
- `apps/api/src/settings/login-page.controller.ts`
- `apps/api/src/settings/ui-identity.controller.ts`
- `apps/api/src/templates/upload.interceptor.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.settings.ts`
- `contracts/openapi.yaml`
- `db/sql/202701021434_upload_max_mb.sql`
Tests:
- `apps/api/test/upload-cap.test.ts`
Docs:
- `docs/changelog-fragments/2026-12-01-upload-max-mb.md`
