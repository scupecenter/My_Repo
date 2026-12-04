# R3-39: pinned saved filter chips

Spec note for PR #1189, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: R3-39: pinned saved filter chips
- Base branch: `main`
- Size: 9 files changed, 89 insertions(+), 3 deletions(-)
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
- en (5): chip_pin, chip_unpin, chips, extra_view_chips, extra_view_chips_hint
- ar (5): chip_pin, chip_unpin, chips, extra_view_chips, extra_view_chips_hint

## Tests added
- ui extra view_chips (`apps/web/src/lib/uiExtras.view-chips.test.ts`)
- is a listed option that is off by default and does not turn the older options off (`apps/web/src/lib/uiExtras.view-chips.test.ts`)
- turns on and off for the person (`apps/web/src/lib/uiExtras.view-chips.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/components/SavedViews.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/uiExtras.ts`
Tests:
- `apps/web/src/lib/uiExtras.view-chips.test.ts`
Docs:
- `docs/changelog-fragments/2026-11-30-pinned-view-chips.md`
- `docs/ops/pinned-view-chips.md`
