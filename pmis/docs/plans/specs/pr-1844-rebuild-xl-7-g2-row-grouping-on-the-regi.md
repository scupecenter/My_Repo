# Rebuild: XL-7 g2 row grouping on the register grid

Spec note for PR #1844, extracted from the diff against its base branch (`feat/register-groups-g1-r`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Rebuild: XL-7 g2 row grouping on the register grid
- Base branch: `feat/register-groups-g1-r`
- Size: 21 files changed, 590 insertions(+), 4 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1411_grid_groups.sql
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
- ui.gg_title
- ui.gg_note
- ui.gg_enabled
- common.save
- common.cancel
- tstd.settings_read_only
- settings.audited

## Strings added (key names)
- en (13): group_by, group_then, group_none, group_collapse, group_expand, group_blank, group_toggle, group_rows, group_unloaded, group_tip, gg_title, gg_note, gg_enabled
- ar (13): group_by, group_then, group_none, group_collapse, group_expand, group_blank, group_toggle, group_rows, group_unloaded, group_tip, gg_title, gg_note, gg_enabled

## Tests added
- ${c.locale}/${c.theme} (`apps/web/e2e/register-grid-groups.spec.ts`)
- off by default, switched on in Settings, groups the rows by state and folds a group (`apps/web/e2e/register-grid-groups.spec.ts`)
- register row grouping helpers (`apps/web/src/lib/registerGroups.test.ts`)
- parses and formats the group keys, two at most, no repeat (`apps/web/src/lib/registerGroups.test.ts`)
- groups text, list, date and system columns, not numbers or multi-value fields (`apps/web/src/lib/registerGroups.test.ts`)
- sorts by the group keys first and keeps the person\ (`apps/web/src/lib/registerGroups.test.ts`)
- reads a row value, blank as null (`apps/web/src/lib/registerGroups.test.ts`)
- draws a header where a group starts and hides the rows of a folded group (`apps/web/src/lib/registerGroups.test.ts`)
- two levels: a sub header where the second value changes; folding the parent hides the children (`apps/web/src/lib/registerGroups.test.ts`)
- shows the groups the loaded rows have not reached as folded headers while more pages wait (`apps/web/src/lib/registerGroups.test.ts`)
- Settings > Screens > Tables > Register row grouping (0.15.1413) (`apps/web/src/pages/settings/GridGroupsSettings.test.tsx`)
- is off by default; the admin turns it on with a reason (`apps/web/src/pages/settings/GridGroupsSettings.test.tsx`)
- is read only for a user who cannot edit display defaults (`apps/web/src/pages/settings/GridGroupsSettings.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1411_grid_groups/migration.sql`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/uiFeatures.ts`
- `apps/web/src/api/uiGridGroups.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/registerGroups.ts`
- `apps/web/src/mocks/handlers.registers.ts`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/pages/Register.tsx`
- `apps/web/src/pages/settings/GridGroupsSettings.tsx`
- `apps/web/src/pages/settings/Settings.tsx`
- `contracts/openapi.yaml`
- `db/sql/1411_grid_groups.sql`
Tests:
- `apps/web/e2e/register-grid-groups.spec.ts`
- `apps/web/src/lib/registerGroups.test.ts`
- `apps/web/src/pages/settings/GridGroupsSettings.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-register-row-grouping.md`
- `docs/customer/README.md`
- `docs/customer/register-row-grouping.md`
