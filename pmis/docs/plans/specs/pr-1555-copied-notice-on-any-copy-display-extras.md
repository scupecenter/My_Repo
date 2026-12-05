# Copied notice on any copy (display extras)

Spec note for PR #1555, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Copied notice on any copy (display extras)
- Base branch: `main`
- Size: 10 files changed, 117 insertions(+), 2 deletions(-)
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
- en (3): copied, extra_copy_toast, extra_copy_toast_hint
- ar (3): copied, extra_copy_toast, extra_copy_toast_hint

## Tests added
- copied notice (${c.locale}, ${c.w}px) (`apps/web/e2e/copy-toast.spec.ts`)
- copy notice (`apps/web/src/pages/CopyToast.test.tsx`)
- shows once for a copy of selected text (`apps/web/src/pages/CopyToast.test.tsx`)
- is quiet when nothing is selected (`apps/web/src/pages/CopyToast.test.tsx`)
- counts a selected range inside a text field (`apps/web/src/pages/CopyToast.test.tsx`)
- stays quiet for the copy a button makes through copyText, and when switched off (`apps/web/src/pages/CopyToast.test.tsx`)

## Files
Code:
- `apps/web/src/components/CopyToast.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/uiExtras.ts`
- `apps/web/src/main.tsx`
Tests:
- `apps/web/e2e/copy-toast.spec.ts`
- `apps/web/src/pages/CopyToast.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-copy-toast.md`
- `docs/customer/display-extras.md`
