# ENG-10 locks for sites/documents + ENG-14 OCR (draft, off by default)

Spec note for PR #1552, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: ENG-10 locks for sites/documents + ENG-14 OCR (draft, off by default)
- Base branch: `main`
- Size: 41 files changed, 1803 insertions(+), 49 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1470_entity_locks_site_document.sql, 1471_document_ocr_options.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- PUT /ocr (`apps/api/src/documents/document-text.controller.ts`)
- GET / (`apps/api/src/settings/entity-lock-settings.controller.ts`)
- PUT /:kind (`apps/api/src/settings/entity-lock-settings.controller.ts`)

## Contract paths added
- /admin/document-search-index/ocr
- /settings/entity-locks
- /settings/entity-locks/{kind}

## Schema models added
- none

## Settings keys referenced
- settings.audited
- dsi.ocr_title
- dsi.ocr_note
- dsi.ocr_on
- dsi.ocr_off
- dsi.ocr_limits
- dsi.ocr_turn_off
- dsi.ocr_turn_on
- dsi.ocr_edit
- dsi.ocr_langs
- dsi.ocr_pages
- dsi.ocr_mb
- dsi.ocr_batch
- entity_locks.setting_on
- entity_locks.setting_off
- entity_locks.setting_turn_off
- entity_locks.setting_turn_on
- entity_locks.setting_note

## Strings added (key names)
- en (29): section_documents_locks, none, setting_site_label, setting_site_hint, setting_document_label, setting_document_hint, kind_site, kind_document, setting_note, setting_on, setting_off, setting_turn_on, setting_turn_off, never, ocr, ocr_pending, ocr_none, ocr_title, ocr_note, ocr_on, ocr_off, ocr_limits, ocr_turn_on, ocr_turn_off, ocr_edit
- ar (29): section_documents_locks, none, setting_site_label, setting_site_hint, setting_document_label, setting_document_hint, kind_site, kind_document, setting_note, setting_on, setting_off, setting_turn_on, setting_turn_off, never, ocr, ocr_pending, ocr_none, ocr_title, ocr_note, ocr_on, ocr_off, ocr_limits, ocr_turn_on, ocr_turn_off, ocr_edit

## Tests added
- ENG-10: the two switches (`apps/api/test/entity-locks-site-document.test.ts`)
- both kinds are off by default; only a System Admin reads or changes them (`apps/api/test/entity-locks-site-document.test.ts`)
- a change needs a reason and the current version, and is audited (`apps/api/test/entity-locks-site-document.test.ts`)
- ENG-10: a locked site (`apps/api/test/entity-locks-site-document.test.ts`)
- cannot be locked while the kind is off; once on, a lock refuses the writers for a non-admin and the list says so (`apps/api/test/entity-locks-site-document.test.ts`)
- a site column lock refuses a patch that names the column; a non-admin cannot lock (`apps/api/test/entity-locks-site-document.test.ts`)
- ocrKindOf (`apps/api/test/ocr.test.ts`)
- reads scanned pdf and raster images, not svg, gif, webp or office files (`apps/api/test/ocr.test.ts`)
- ocrConfigFrom (`apps/api/test/ocr.test.ts`)
- keeps good values, clamps numbers, and refuses a language list that is not plain codes (`apps/api/test/ocr.test.ts`)
- ocrBytes (`apps/api/test/ocr.test.ts`)
- reads an image with one tesseract call and normalises the text (`apps/api/test/ocr.test.ts`)
- draws the pdf pages with the page cap, reads each in order and removes the temp directory (`apps/api/test/ocr.test.ts`)
- answers empty for blank text, unsupported for other files, too_large over the cap, and failed when a program fails (`apps/api/test/ocr.test.ts`)
- Settings > Documents > Search index > OCR (`apps/web/src/pages/documentSearchIndex.test.tsx`)
- shows the OCR counts, the state off and the limits (`apps/web/src/pages/documentSearchIndex.test.tsx`)
- shows no OCR card when the server sends no OCR settings, and renders in Arabic (`apps/web/src/pages/documentSearchIndex.test.tsx`)
- renders the card in Arabic (`apps/web/src/pages/documentSearchIndex.test.tsx`)
- Settings > Documents > Locks (`apps/web/src/pages/entityLockSettings.test.tsx`)
- shows both kinds off and opens the reason dialog to turn one on (`apps/web/src/pages/entityLockSettings.test.tsx`)
- renders in Arabic (`apps/web/src/pages/entityLockSettings.test.tsx`)
- The lock button of a site or a document (`apps/web/src/pages/entityLockSettings.test.tsx`)
- is hidden while the kind is off (`apps/web/src/pages/entityLockSettings.test.tsx`)
- shows once the kind is on (`apps/web/src/pages/entityLockSettings.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1470_entity_locks_site_document/migration.sql`
- `apps/api/prisma/migrations/1471_document_ocr_options/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/documents/document-text.controller.ts`
- `apps/api/src/documents/document-text.service.ts`
- `apps/api/src/documents/ocr.ts`
- `apps/api/src/entity-locks/entity-locks.service.ts`
- `apps/api/src/search/search.service.ts`
- `apps/api/src/settings/entity-lock-settings.controller.ts`
- `apps/api/src/settings/entity-lock-settings.service.ts`
- `apps/web/src/api/documentSearchIndex.ts`
- `apps/web/src/api/entityLockSettings.ts`
- `apps/web/src/api/entityLocks.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/DocSlots.tsx`
- `apps/web/src/components/EntityLocks.tsx`
- `apps/web/src/components/RecordDocuments.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/Site.tsx`
- `apps/web/src/pages/settings/DocumentSearchIndex.tsx`
- `apps/web/src/pages/settings/EntityLockSettings.tsx`
- `apps/web/src/pages/settings/Settings.tsx`
- `apps/web/src/pages/settings/settingsWhereUsed.ts`
- `contracts/openapi.yaml`
- `db/sql/1470_entity_locks_site_document.sql`
- `db/sql/1471_document_ocr_options.sql`
- `design/screens/app/settings-notifications-ar-dark.png`
- `design/screens/latest/17-registry-visibility.png`
Tests:
- `apps/api/test/entity-locks-site-document.test.ts`
- `apps/api/test/ocr.test.ts`
- `apps/web/src/pages/documentSearchIndex.test.tsx`
- `apps/web/src/pages/entityLockSettings.test.tsx`
- `apps/web/src/pages/localSignIn.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-eng10-eng14-locks-ocr.md`
- `docs/reference/legacy-dashboard/GSDN_Dashboard.html`
- `docs/reference/legacy-dashboard/src/sheetjs.html`
