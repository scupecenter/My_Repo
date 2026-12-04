# feat(web): board swimlanes by any list field and card fields

Spec note for PR #1067, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(web): board swimlanes by any list field and card fields
- Base branch: `main`
- Size: 9 files changed, 94 insertions(+), 10 deletions(-)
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
- en (3): lane_field, card_fields, card_fields_hint
- ar (3): lane_field, card_fields, card_fields_hint

## Tests added
- board: swimlanes by any list field and the fields shown on each card, kept in the URL (and so in a saved view) (`apps/web/src/pages/registerLayouts.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `README_AR.md`
- `apps/web/src/components/RegisterViews.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/pages/Register.tsx`
Tests:
- `apps/web/src/pages/registerLayouts.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-03-board-lanes-card-fields.md`
