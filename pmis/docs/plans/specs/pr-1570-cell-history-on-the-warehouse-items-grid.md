# Cell history on the Warehouse Items grid (item 30.4)

Spec note for PR #1570, extracted from the diff against its base branch (`build/r3-37-cell-history`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Cell history on the Warehouse Items grid (item 30.4)
- Base branch: `build/r3-37-cell-history`
- Size: 9 files changed, 212 insertions(+), 9 deletions(-)
- Class: Behavior-changing: touches apps/web
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: unchanged

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- none

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- cell history button (${c.locale}) (`apps/web/e2e/cell-history.spec.ts`)
- cell history stays hidden while the switch is off (`apps/web/e2e/cell-history.spec.ts`)
- warehouse item cell history (${c.locale}) (`apps/web/e2e/warehouse-item-cell-history.spec.ts`)
- warehouse item cells stay clean with the switch off (${c.locale}) (`apps/web/e2e/warehouse-item-cell-history.spec.ts`)
- ui extra view_chips (`apps/web/src/lib/uiExtras.view-chips.test.ts`)
- is a listed option with its default and does not change the older options (`apps/web/src/lib/uiExtras.view-chips.test.ts`)
- switches on and off for the person (`apps/web/src/lib/uiExtras.view-chips.test.ts`)
- Item 30.4: cell history on the warehouse item grid (shared cell_history switch, off by default) (`apps/web/src/pages/warehouse.test.tsx`)
- shows no cell history buttons until the option is switched on (`apps/web/src/pages/warehouse.test.tsx`)
- with the option on, an Audit Log reader gets a history button per cell and it opens the popover (`apps/web/src/pages/warehouse.test.tsx`)
- a person without the Audit Log read never gets the buttons, even with the option on (`apps/web/src/pages/warehouse.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/components/TaskGrid.tsx`
- `apps/web/src/pages/Warehouse.tsx`
Tests:
- `apps/web/e2e/cell-history.spec.ts`
- `apps/web/e2e/warehouse-item-cell-history.spec.ts`
- `apps/web/src/lib/uiExtras.view-chips.test.ts`
- `apps/web/src/pages/warehouse.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-wh-item-cell-history.md`
