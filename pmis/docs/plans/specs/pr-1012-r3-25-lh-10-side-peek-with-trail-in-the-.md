# R3-25 (LH-10): side-peek with trail in the register drawer

Spec note for PR #1012, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: R3-25 (LH-10): side-peek with trail in the register drawer
- Base branch: `main`
- Size: 11 files changed, 158 insertions(+), 10 deletions(-)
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
- en (3): back, trail, open_tab
- ar (3): back, trail, open_tab

## Tests added
- PeekLink (R3-25) (`apps/web/src/components/peek.test.tsx`)
- is an ordinary link outside a drawer (`apps/web/src/components/peek.test.tsx`)
- opens the record in the panel on a plain click, and leaves Ctrl-click to the browser (`apps/web/src/components/peek.test.tsx`)
- DrawerFrame trail (R3-25) (`apps/web/src/components/peek.test.tsx`)
- shows the path, goes back one step and opens the shown record in a new tab (`apps/web/src/components/peek.test.tsx`)
- shows no trail bar for a record opened directly (`apps/web/src/components/peek.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `README_AR.md`
- `apps/web/src/components/DrawerFrame.tsx`
- `apps/web/src/components/PeekLink.tsx`
- `apps/web/src/components/RegisterDrawer.tsx`
- `apps/web/src/components/RelatedRecords.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
Tests:
- `apps/web/src/components/peek.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-03-side-peek-trail.md`
