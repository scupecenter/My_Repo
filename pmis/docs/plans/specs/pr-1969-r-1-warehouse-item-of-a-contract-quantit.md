# R-1: warehouse item of a Contract Quantities line is a picked, checked link

Spec note for PR #1969, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: R-1: warehouse item of a Contract Quantities line is a picked, checked link
- Base branch: `main`
- Size: 10 files changed, 221 insertions(+)
- Class: Behavior-changing: touches apps/api, apps/web, db
- Migration: 3310_boq_item_link.sql
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: en and ar changed

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- none

## Strings added (key names)
- en (3): none, unknown, hint
- ar (3): none, unknown, hint

## Tests added
- BoqItemSelect (`apps/web/src/components/BoqItemSelect.test.tsx`)
- lists the active items and hands back the chosen id (`apps/web/src/components/BoqItemSelect.test.tsx`)
- keeps an orphan id visible and marked (`apps/web/src/components/BoqItemSelect.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/3310_boq_item_link/migration.sql`
- `apps/web/src/components/BoqItemSelect.tsx`
- `apps/web/src/components/RegisterDrawer.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `db/sql/3310_boq_item_link.sql`
Tests:
- `apps/web/src/components/BoqItemSelect.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-boq-item-link.md`
- `docs/spec/boq-item-link.md`
