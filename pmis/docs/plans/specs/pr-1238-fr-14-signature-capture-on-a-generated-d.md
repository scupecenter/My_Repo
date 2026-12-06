# FR-14: signature capture on a generated document

Spec note for PR #1238, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: FR-14: signature capture on a generated document
- Base branch: `main`
- Size: 21 files changed, 720 insertions(+), 3 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1168_form_signatures.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /library/generated/:id/signatures (`apps/api/src/library/library.controller.ts`)
- POST /library/generated/:id/signatures (`apps/api/src/library/library.controller.ts`)

## Contract paths added
- /library/generated/{doc_id}/signatures

## Schema models added
- none

## Settings keys referenced
- none

## Strings added (key names)
- en (12): title, none, method, draw, type, name, role, canvas, clear, submit, done, image_alt
- ar (12): title, none, method, draw, type, name, role, canvas, clear, submit, done, image_alt

## Tests added
- withSignatureBlock (`apps/api/test/library-signature-block.test.ts`)
- returns the file unchanged when nobody signed (`apps/api/test/library-signature-block.test.ts`)
- adds the block before the closing body tag with name, role and time (`apps/api/test/library-signature-block.test.ts`)
- escapes names and refuses an image that is not a PNG data URL (`apps/api/test/library-signature-block.test.ts`)
- shows a drawn PNG (`apps/api/test/library-signature-block.test.ts`)
- SignaturePanel (`apps/web/src/pages/library/SignaturePanel.test.tsx`)
- signs by typing, sends the name and the role, and lists the signature (`apps/web/src/pages/library/SignaturePanel.test.tsx`)
- offers no signing on a voided document (`apps/web/src/pages/library/SignaturePanel.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1168_form_signatures/migration.sql`
- `apps/api/src/library/library.controller.ts`
- `apps/api/src/library/library.service.ts`
- `apps/api/src/library/render.ts`
- `apps/web/src/api/library.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.library.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/library/Forms.tsx`
- `apps/web/src/pages/library/SignaturePanel.tsx`
- `contracts/openapi.yaml`
- `db/sql/1168_form_signatures.sql`
Tests:
- `apps/api/test/library-signature-block.test.ts`
- `apps/web/src/pages/library/SignaturePanel.test.tsx`
- `apps/web/src/pages/localSignIn.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-03-fr14-signatures.md`
- `docs/ops/data-reset.md`
