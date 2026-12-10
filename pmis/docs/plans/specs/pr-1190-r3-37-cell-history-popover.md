# R3-37: cell history popover

Spec note for PR #1190, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: R3-37: cell history popover
- Base branch: `main`
- Size: 15 files changed, 175 insertions(+), 7 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web
- Migration: none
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
- en (7): chip_pin, chip_unpin, chips, extra_cell_history, extra_cell_history_hint, extra_view_chips, extra_view_chips_hint
- ar (7): chip_pin, chip_unpin, chips, extra_cell_history, extra_cell_history_hint, extra_view_chips, extra_view_chips_hint

## Tests added
- ui extra cell_history (`apps/web/src/lib/uiExtras.cell-history.test.ts`)
- is a listed option that is off by default and does not turn the older options off (`apps/web/src/lib/uiExtras.cell-history.test.ts`)
- turns on and off for the person (`apps/web/src/lib/uiExtras.cell-history.test.ts`)
- cell history in the task grid (`apps/web/src/pages/cellHistoryTable.test.tsx`)
- shows no history button until the option is switched on (`apps/web/src/pages/cellHistoryTable.test.tsx`)
- with the option on, an Audit Log reader gets the button and it opens the popover without opening the row (`apps/web/src/pages/cellHistoryTable.test.tsx`)
- a person without the Audit Log read never gets the button, even with the option on (`apps/web/src/pages/cellHistoryTable.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/src/app.module.ts`
- `apps/web/src/components/SavedViews.tsx`
- `apps/web/src/components/TaskGrid.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/uiExtras.ts`
- `apps/web/src/pages/Register.tsx`
Tests:
- `apps/web/src/lib/uiExtras.cell-history.test.ts`
- `apps/web/src/pages/cellHistoryTable.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-30-cell-history-popover.md`
- `docs/changelog-fragments/2026-11-30-pinned-view-chips.md`
- `docs/ops/cell-history-popover.md`
- `docs/ops/pinned-view-chips.md`
