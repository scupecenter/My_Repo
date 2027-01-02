# ENG-15: electronic sign-off of documents, stamped on a copy (draft)

Spec note for PR #1536, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: ENG-15: electronic sign-off of documents, stamped on a copy (draft)
- Base branch: `main`
- Size: 40 files changed, 2459 insertions(+), 24 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 202701021224_document_signoff.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /signoff-settings (`apps/api/src/signoff/signoff.controller.ts`)
- GET /settings/document-signoff (`apps/api/src/signoff/signoff.controller.ts`)
- PUT /settings/document-signoff (`apps/api/src/signoff/signoff.controller.ts`)
- GET /documents/signoffs (`apps/api/src/signoff/signoff.controller.ts`)
- POST /documents/signoffs (`apps/api/src/signoff/signoff.controller.ts`)
- POST /documents/signoffs/revocations (`apps/api/src/signoff/signoff.controller.ts`)
- GET /documents/signoffs/:id/copy (`apps/api/src/signoff/signoff.controller.ts`)

## Contract paths added
- /signoff-settings
- /settings/document-signoff
- /documents/signoffs
- /documents/signoffs/revocations
- /documents/signoffs/{signoff_id}/copy

## Schema models added
- none

## Settings keys referenced
- signoff.settings_title
- signoff.settings_note
- signoff.enabled
- signoff.steps
- signoff.corner
- signoff.page
- common.save
- settings.audited
- signoff.confirm_note

## Strings added (key names)
- en (28): title, empty, level, sign_level, signed, revoked_badge, view_copy, revoke, revoke_title, revoke_note, revoke_event, old_version_note, settings_title, settings_note, enabled, steps, steps_1, steps_2, corner, corner_bottom_right, corner_bottom_left, page, page_last, page_first, confirm_note
- ar (28): title, empty, level, sign_level, signed, revoked_badge, view_copy, revoke, revoke_title, revoke_note, revoke_event, old_version_note, settings_title, settings_note, enabled, steps, steps_1, steps_2, corner, corner_bottom_right, corner_bottom_left, page, page_last, page_first, confirm_note

## Tests added
- ENG-15 sign-off guard (`apps/api/test/signoff-guard.test.ts`)
- is off by default: nobody signs (`apps/api/test/signoff-guard.test.ts`)
- keeps the level order, the right and the revoke rules (`apps/api/test/signoff-guard.test.ts`)
- lets the signer, and a System Admin, revoke without the right and after the file is withdrawn (`apps/api/test/signoff-guard.test.ts`)
- shows a sign-off and its copy only where the document is visible (`apps/api/test/signoff-guard.test.ts`)
- sign-off stamp (`apps/api/test/signoff-stamp.test.ts`)
- latinOnly keeps Latin text and drops other scripts (`apps/api/test/signoff-stamp.test.ts`)
- isPdf looks for the header in the first kilobyte (`apps/api/test/signoff-stamp.test.ts`)
- stamps a copy: the original bytes are untouched and the copy is a readable PDF with the same page count (`apps/api/test/signoff-stamp.test.ts`)
- stamps both corners and both levels, and a non-Latin name still stamps with the employee id (`apps/api/test/signoff-stamp.test.ts`)
- refuses a file that is not a readable PDF, so the caller issues a certificate (`apps/api/test/signoff-stamp.test.ts`)
- the certificate is a one-page PDF listing every sign-off (`apps/api/test/signoff-stamp.test.ts`)
- ENG-15 sign-off (`apps/api/test/signoff-wiring.test.ts`)
- every SQL door the service calls is defined by a migration (`apps/api/test/signoff-wiring.test.ts`)
- every route of the controller is in the contract (`apps/api/test/signoff-wiring.test.ts`)
- the classes are registered in the app module (`apps/api/test/signoff-wiring.test.ts`)
- document sign-off setting (off by default) (`apps/web/src/pages/signoff.test.tsx`)
- is off until an admin switches it on with step-up, a reason and the version (`apps/web/src/pages/signoff.test.tsx`)
- shows the Settings screen (`apps/web/src/pages/signoff.test.tsx`)
- signing and revoking (`apps/web/src/pages/signoff.test.tsx`)
- signs level 1, refuses a second level 1 and the same person at level 2, revokes with a reason (`apps/web/src/pages/signoff.test.tsx`)
- the shared panel (`apps/web/src/pages/signoff.test.tsx`)
- shows the sign-offs of a document; the copy button has an aria-label; level 2 is not offered to the same person (`apps/web/src/pages/signoff.test.tsx`)
- lists the sign-offs of an older version read-only, with the revoke available (`apps/web/src/pages/signoff.test.tsx`)
- shows nothing while the switch is off (`apps/web/src/pages/signoff.test.tsx`)

## Files
Code:
- `apps/api/package-lock.json`
- `apps/api/package.json`
- `apps/api/prisma/migrations/202701021224_document_signoff/migration.sql`
- `apps/api/prisma/schema.prisma`
- `apps/api/src/access/access.service.ts`
- `apps/api/src/app.module.ts`
- `apps/api/src/common/db-errors.ts`
- `apps/api/src/common/problem.ts`
- `apps/api/src/me/me.service.ts`
- `apps/api/src/permissions/catalogue.ts`
- `apps/api/src/permissions/custom-modules.ts`
- `apps/api/src/permissions/permissions.service.ts`
- `apps/api/src/signoff/signoff.controller.ts`
- `apps/api/src/signoff/signoff.service.ts`
- `apps/api/src/signoff/stamp.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/signoff.ts`
- `apps/web/src/components/DocSlots.tsx`
- `apps/web/src/components/SignoffPanel.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.admin.ts`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/library/Archive.tsx`
- `apps/web/src/pages/library/Forms.tsx`
- `apps/web/src/pages/settings/Settings.tsx`
- `apps/web/src/pages/settings/SignoffSettings.tsx`
- `apps/web/src/pages/settings/settingsWhereUsed.ts`
- `contracts/openapi.yaml`
- `db/sql/202701021224_document_signoff.sql`
Tests:
- `apps/api/test/signoff-guard.test.ts`
- `apps/api/test/signoff-stamp.test.ts`
- `apps/api/test/signoff-wiring.test.ts`
- `apps/web/src/components/docslotsGenerated.test.tsx`
- `apps/web/src/components/docslotsOpenReplace.test.tsx`
- `apps/web/src/pages/signoff.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-document-signoff.md`
- `docs/ops/document-signoff.md`
