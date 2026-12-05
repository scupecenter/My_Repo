# WH-22: lock icon in register tables

Spec note for PR #1626, extracted from the diff against its base branch (`feat/items-4-10-22-locks-qr-bins`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: WH-22: lock icon in register tables
- Base branch: `feat/items-4-10-22-locks-qr-bins`
- Size: 4 files changed, 32 insertions(+), 7 deletions(-)
- Class: Behavior-changing: touches apps/web
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: unchanged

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
- WH-22: a locked row shows the lock icon (Tip + aria-label) in the table (`apps/web/src/pages/registerLocks.test.tsx`)

## Files
Code:
- `apps/web/src/pages/Register.tsx`
Tests:
- `apps/web/src/pages/registerLocks.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-wh22-register-lock-icon.md`
