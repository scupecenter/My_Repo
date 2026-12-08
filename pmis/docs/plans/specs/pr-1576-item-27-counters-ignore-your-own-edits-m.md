# Item 27: counters ignore your own edits, Mark all as seen, Warehouse counter

Spec note for PR #1576, extracted from the diff against its base branch (`eng17`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Item 27: counters ignore your own edits, Mark all as seen, Warehouse counter
- Base branch: `eng17`
- Size: 11 files changed, 118 insertions(+), 33 deletions(-)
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
- en (1): new_count
- ar (1): new_count

## Tests added
- ignores the caller's own edits and returns seen_at (item 27, 2026-12-01) (`apps/api/test/register-new-counts.test.ts`)
- counts per register, rolls up on a folded group (`apps/web/src/components/navCounts.test.tsx`)
- opening a register keeps its counter until "mark all as seen", which clears it and leaves the others (item 27) (`apps/web/src/components/navCounts.test.tsx`)
- shows the warehouse counter on its /warehouse menu entry (item 27) (`apps/web/src/components/navCounts.test.tsx`)
- highlights the changed rows as new until the register is marked seen (item 27) (`apps/web/src/components/navCounts.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/src/registers/registers.service.ts`
- `apps/web/src/api/navCounts.ts`
- `apps/web/src/components/Shell.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.registers.ts`
- `apps/web/src/pages/Register.tsx`
Tests:
- `apps/api/test/register-new-counts.test.ts`
- `apps/web/src/components/navCounts.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-register-counter-followups.md`
