# LI-7: row hover quick actions and key C for a new row

Spec note for PR #1185, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: LI-7: row hover quick actions and key C for a new row
- Base branch: `main`
- Size: 22 files changed, 421 insertions(+), 12 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1068_row_quick.sql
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
- rqk.title
- rqk.note
- rqk.hover_actions
- rqk.add_key
- common.save
- common.cancel
- tstd.settings_read_only
- settings.audited

## Strings added (key names)
- en (5): title, note, hover_actions, add_key, label
- ar (5): title, note, hover_actions, add_key, label

## Tests added
- ${locale}: row quick settings are off by default (`apps/web/e2e/row-quick.spec.ts`)
- row quick actions (LI-7) (`apps/web/src/components/rowQuick.test.tsx`)
- shows nothing while the settings are off (`apps/web/src/components/rowQuick.test.tsx`)
- shows the controls the row already has when the pointer rests on it, and runs them (`apps/web/src/components/rowQuick.test.tsx`)
- key C focuses the inline add row, or presses New when there is none (`apps/web/src/components/rowQuick.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1068_row_quick/migration.sql`
- `apps/web/src/api/rowQuick.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/uiFeatures.ts`
- `apps/web/src/components/RowHoverBar.tsx`
- `apps/web/src/components/Shell.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/pages/settings/RowQuickSettings.tsx`
- `apps/web/src/pages/settings/Settings.tsx`
- `contracts/openapi.yaml`
- `db/sql/1068_row_quick.sql`
Tests:
- `apps/api/test/ui-features.test.ts`
- `apps/web/e2e/row-quick.spec.ts`
- `apps/web/src/components/rowQuick.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-29-row-quick.md`
- `docs/customer/README.md`
- `docs/customer/row-quick.md`
- `docs/reference/relations-map.md`
