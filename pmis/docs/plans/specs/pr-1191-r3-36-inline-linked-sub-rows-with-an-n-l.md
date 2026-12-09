# R3-36: inline linked sub-rows with an N linked column

Spec note for PR #1191, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: R3-36: inline linked sub-rows with an N linked column
- Base branch: `main`
- Size: 18 files changed, 292 insertions(+), 7 deletions(-)
- Class: Behavior-changing: touches apps/web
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
- en (10): chip_pin, chip_unpin, chips, extra_linked_subrows, extra_linked_subrows_hint, extra_cell_history, extra_cell_history_hint, extra_view_chips, extra_view_chips_hint, sub_toggle
- ar (10): chip_pin, chip_unpin, chips, extra_linked_subrows, extra_linked_subrows_hint, extra_cell_history, extra_cell_history_hint, extra_view_chips, extra_view_chips_hint, sub_toggle

## Tests added
- LinkedToggle (`apps/web/src/components/linkedSubRows.test.tsx`)
- renders nothing while the reader has no data or no links (`apps/web/src/components/linkedSubRows.test.tsx`)
- shows the count of the linked records, both directions, and toggles (`apps/web/src/components/linkedSubRows.test.tsx`)
- LinkedSubRows (`apps/web/src/components/linkedSubRows.test.tsx`)
- lists each linked record with its direction, register, title link and state (`apps/web/src/components/linkedSubRows.test.tsx`)
- ui extra linked_subrows (`apps/web/src/lib/uiExtras.linked-subrows.test.ts`)
- is a listed option that is off by default and does not turn the older options off (`apps/web/src/lib/uiExtras.linked-subrows.test.ts`)
- turns on and off for the person (`apps/web/src/lib/uiExtras.linked-subrows.test.ts`)
- linked sub-rows on the register list (`apps/web/src/pages/registerLinkedSubRows.test.tsx`)
- no button while the option is off (the default) (`apps/web/src/pages/registerLinkedSubRows.test.tsx`)
- with the option on, the row with links shows the count and opens the sub-rows (`apps/web/src/pages/registerLinkedSubRows.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/components/LinkedSubRows.tsx`
- `apps/web/src/components/SavedViews.tsx`
- `apps/web/src/components/TaskGrid.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/uiExtras.ts`
- `apps/web/src/pages/Register.tsx`
Tests:
- `apps/web/src/components/linkedSubRows.test.tsx`
- `apps/web/src/lib/uiExtras.linked-subrows.test.ts`
- `apps/web/src/pages/registerLinkedSubRows.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-30-cell-history-popover.md`
- `docs/changelog-fragments/2026-11-30-linked-subrows.md`
- `docs/changelog-fragments/2026-11-30-pinned-view-chips.md`
- `docs/ops/cell-history-popover.md`
- `docs/ops/linked-subrows.md`
- `docs/ops/pinned-view-chips.md`
