# SL-11 batch 3: assign, invite and snag dialogs, ten native selects to ChooserSelect (draft)

Spec note for PR #1746, extracted from the diff against its base branch (`feat/sl11-b2-components`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: SL-11 batch 3: assign, invite and snag dialogs, ten native selects to ChooserSelect (draft)
- Base branch: `feat/sl11-b2-components`
- Size: 15 files changed, 78 insertions(+), 28 deletions(-)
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
- none

## Files
Code:
- `apps/web/src/components/AssignDialog.tsx`
- `apps/web/src/components/InviteDialog.tsx`
- `apps/web/src/components/SiteSnags.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
Tests:
- `apps/web/src/lib/selectMetric.test.ts`
- `apps/web/src/pages/docsRegistersSnags.test.tsx`
- `apps/web/src/pages/invitations.test.tsx`
- `apps/web/src/pages/p6DocsSnags.test.tsx`
- `apps/web/src/pages/peopleRealShapes.test.tsx`
- `apps/web/src/pages/phase3a.test.tsx`
- `apps/web/src/test/chooser.ts`
Docs:
- `docs/changelog-fragments/2026-12-03-sl11-batch5.md`
- `docs/spec/ds12-field-empty-state.md`
- `docs/spec/sl11-select-to-chooser.md`
