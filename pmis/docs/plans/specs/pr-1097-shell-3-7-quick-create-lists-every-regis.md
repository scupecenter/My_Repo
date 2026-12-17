# Shell 3/7: quick-create lists every register, also in the palette

Spec note for PR #1097, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Shell 3/7: quick-create lists every register, also in the palette
- Base branch: `main`
- Size: 11 files changed (prepared on main 0b9d15be653d in wave11 prep; insertions/deletions in the prepared diff)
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
- en (2): qc_register, create
- ar (2): qc_register, create

## Tests added
- quick create lists the registers (shell 3) (`apps/web/src/components/quickCreateRegisters.test.tsx`)
- orders recents first, then the catalogue order, and keeps only the registers the person can open (`apps/web/src/components/quickCreateRegisters.test.tsx`)
- the + and the palette offer a New form of a register that opens its page (`apps/web/src/components/quickCreateRegisters.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/components/CommandPalette.tsx`
- `apps/web/src/components/Shell.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/quickCreate.ts`
Tests:
- `apps/web/src/components/quickCreateRegisters.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-03-shell-quick-create.md`
