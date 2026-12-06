# Item 29: Recently removed index in the recycle bin (read only)

Spec note for PR #1564, extracted from the diff against its base branch (`eng2-recycle-bin-documents`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Item 29: Recently removed index in the recycle bin (read only)
- Base branch: `eng2-recycle-bin-documents`
- Size: 18 files changed, 1092 insertions(+), 81 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1486_recycle_bin_removed.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /removed (`apps/api/src/registers/recycle-bin.controller.ts`)

## Contract paths added
- /recycle-bin/removed

## Schema models added
- none

## Settings keys referenced
- none

## Strings added (key names)
- en (13): removed_title, removed_hint, removed_note, removed_none, removed_what, removed_kind, removed_when, removed_reason, removed_kind_user, removed_kind_saved_view, removed_kind_matrix_cell, removed_kind_form_template, removed_kind_register_field
- ar (13): removed_title, removed_hint, removed_note, removed_none, removed_what, removed_kind, removed_when, removed_reason, removed_kind_user, removed_kind_saved_view, removed_kind_matrix_cell, removed_kind_form_template, removed_kind_register_field

## Tests added
- lists the recently removed items for a System Admin only (0.15.1486) (`apps/api/test/recycle-bin.test.ts`)
- lists the recently removed items with counts and links, read only (`apps/web/src/pages/recycleBin.test.tsx`)

## Files
Code:
- `apps/api/prisma/migrations/1486_recycle_bin_removed/migration.sql`
- `apps/api/src/registers/recycle-bin.controller.ts`
- `apps/api/src/registers/recycle-bin.service.ts`
- `apps/web/src/api/recycleBin.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/settings/RecycleBin.tsx`
- `contracts/openapi.yaml`
- `db/sql/1486_recycle_bin_removed.sql`
Tests:
- `apps/api/test/recycle-bin.test.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/recycleBin.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-recycle-bin-removed.md`
- `docs/reference/relations-map.md`
- `docs/spec/recycle-bin-removed.md`
