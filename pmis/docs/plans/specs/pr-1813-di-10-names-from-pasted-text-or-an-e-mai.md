# DI-10 names from pasted text or an e-mail body (re-land of #952)

Spec note for PR #1813, extracted from the diff against its base branch (`feat/di8-reland`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: DI-10 names from pasted text or an e-mail body (re-land of #952)
- Base branch: `feat/di8-reland`
- Size: 10 files changed, 100 insertions(+), 8 deletions(-)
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
- en (2): review_names, review_found
- ar (2): review_names, review_found

## Tests added
- names from pasted text (DI-10) (`apps/web/src/lib/pasteNames.test.ts`)
- reads lines, lists, bullets and notes, drops quotes, greetings and the signature, keeps order and removes repeats (`apps/web/src/lib/pasteNames.test.ts`)
- caps the list and ignores one-letter pieces (`apps/web/src/lib/pasteNames.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/src/settings/imports-settings.controller.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/pasteNames.ts`
- `apps/web/src/pages/IntakeReview.tsx`
Tests:
- `apps/web/src/lib/pasteNames.test.ts`
Docs:
- `docs/changelog-fragments/2026-12-02-di10-paste-names.md`
