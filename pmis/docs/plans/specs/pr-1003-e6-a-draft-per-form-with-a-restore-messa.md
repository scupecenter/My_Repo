# E6: a draft per form with a restore message

Spec note for PR #1003, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: E6: a draft per form with a restore message
- Base branch: `main`
- Size: 9 files changed, 159 insertions(+), 10 deletions(-)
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
- en (3): draft_found, draft_restore, draft_discard
- ar (3): draft_found, draft_restore, draft_discard

## Tests added
- form drafts (`apps/web/src/lib/formDraft.test.tsx`)
- keeps text fields, never password fields, and expires (`apps/web/src/lib/formDraft.test.tsx`)
- restores into a controlled input (`apps/web/src/lib/formDraft.test.tsx`)
- a dialog offers the draft after being closed without saving and clears it after a save (`apps/web/src/lib/formDraft.test.tsx`)
- an inline panel offers a kept draft again and restores it (`apps/web/src/lib/formDraft.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/components/FormDialog.tsx`
- `apps/web/src/components/InlinePanel.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/formDraft.ts`
Tests:
- `apps/web/src/lib/formDraft.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-29-e6-form-drafts.md`

> Update: reworked onto main's server-side `useFormDraft`. The runtime, test and string changes listed below were dropped as already on main; this PR now holds notes only.
