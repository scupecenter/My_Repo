# L-Tree batch 1c: Settings > Screens switch for the Library side tree (migration 1371)

Spec note for PR #1437, extracted from the diff against its base branch (`feat/library-tree-b1b`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: L-Tree batch 1c: Settings > Screens switch for the Library side tree (migration 1371)
- Base branch: `feat/library-tree-b1b`
- Size: 24 files changed, 358 insertions(+), 10 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1371_ui_tree.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- common.loading
- utree.title
- utree.note
- common.save
- common.cancel
- tstd.settings_read_only
- settings.audited

## Strings added (key names)
- en (6): title, note, archive, media, forms, site_documents
- ar (6): title, note, archive, media, forms, site_documents

## Tests added
- L-Tree: the Settings > Screens switch turns the archive tree off and on (${locale}) (`apps/web/e2e/library-tree-settings.spec.ts`)
- stays hidden when the screen switch of Settings > Screens is off (batch 1c) (`apps/web/src/pages/library/mediaTree.test.tsx`)
- stays hidden when the screen switch of Settings > Screens is off (batch 1c) (`apps/web/src/pages/libraryTree.test.tsx`)
- Settings > Screens > Interface, the side tree switch (`apps/web/src/pages/settings/treeSettings.test.tsx`)
- shows the four screens on by default and an admin saves a change with a reason and If-Match (`apps/web/src/pages/settings/treeSettings.test.tsx`)
- a user without the right reads it only (`apps/web/src/pages/settings/treeSettings.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1371_ui_tree/migration.sql`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/uiFeatures.ts`
- `apps/web/src/api/uiTree.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/pages/library/Archive.tsx`
- `apps/web/src/pages/library/Media.tsx`
- `apps/web/src/pages/settings/Settings.tsx`
- `apps/web/src/pages/settings/TreeSettings.tsx`
- `contracts/openapi.yaml`
- `db/sql/1371_ui_tree.sql`
Tests:
- `apps/api/test/ui-features.test.ts`
- `apps/web/e2e/library-tree-settings.spec.ts`
- `apps/web/src/pages/library/mediaTree.test.tsx`
- `apps/web/src/pages/libraryTree.test.tsx`
- `apps/web/src/pages/settings/treeSettings.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-library-tree-settings.md`
- `docs/customer/README.md`
- `docs/customer/library_tree_settings.md`
- `docs/reference/relations-map.md`
