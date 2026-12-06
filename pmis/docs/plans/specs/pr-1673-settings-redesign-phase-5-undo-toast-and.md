# Settings redesign phase 5: Undo toast and shared banners (rebuild of #1393)

Spec note for PR #1673, extracted from the diff against its base branch (`sr/other-tabs`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Settings redesign phase 5: Undo toast and shared banners (rebuild of #1393)
- Base branch: `sr/other-tabs`
- Size: 8 files changed, 49 insertions(+), 7 deletions(-)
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
- en (0): none
- ar (0): none

## Tests added
- ticking and unticking a label says so with an Undo that reverses it (`apps/web/src/pages/labels.test.tsx`)

## Files
Code:
- `apps/web/src/components/LabelPicker.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/pages/Profile.tsx`
- `apps/web/src/pages/Reconciliation.tsx`
Tests:
- `apps/web/src/pages/labels.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-30-settings-ui-phase5.md`
- `docs/reference/settings-ui-coverage.md`
