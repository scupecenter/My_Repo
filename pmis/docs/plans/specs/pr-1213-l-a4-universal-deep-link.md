# L-A4: universal deep link

Spec note for PR #1213, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: L-A4: universal deep link
- Base branch: `main`
- Size: 13 files changed, 169 insertions(+), 3 deletions(-)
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
- en (1): unknown
- ar (1): unknown

## Tests added
- deep link (`apps/web/src/lib/deepLink.test.ts`)
- maps each kind to the screen that opens the record (`apps/web/src/lib/deepLink.test.ts`)
- refuses unknown kinds, wrong id counts and odd characters (`apps/web/src/lib/deepLink.test.ts`)
- builds the shareable address (`apps/web/src/lib/deepLink.test.ts`)
- toDeepLink (L-A4) (`apps/web/src/lib/deepLink.test.ts`)
- turns the paths the app already uses for a record into the one address, and leaves others alone (`apps/web/src/lib/deepLink.test.ts`)
- meetings open the meetings register, with or without a record (`apps/web/src/lib/deepLink.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/App.tsx`
- `apps/web/src/components/RegisterDrawer.tsx`
- `apps/web/src/components/RowActions.tsx`
- `apps/web/src/components/TaskDrawer.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/deepLink.ts`
- `apps/web/src/pages/GoLink.tsx`
Tests:
- `apps/web/src/lib/deepLink.test.ts`
Docs:
- `docs/changelog-fragments/2026-11-30-universal-deep-link.md`
- `docs/ops/universal-deep-link.md`
