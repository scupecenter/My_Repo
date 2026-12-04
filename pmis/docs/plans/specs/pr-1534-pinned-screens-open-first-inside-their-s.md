# Pinned screens open first inside their sidebar group (pin item 1)

Spec note for PR #1534, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Pinned screens open first inside their sidebar group (pin item 1)
- Base branch: `main`
- Size: 4 files changed, 46 insertions(+), 1 deletion(-)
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
- a pinned screen opens its group first, in the layout order, with the star as its marker (pin item 1) (`apps/web/src/components/sidebar.test.tsx`)
- pinning with the star lifts the screen to the top of its group at once (`apps/web/src/components/sidebar.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/components/Sidebar.tsx`
Tests:
- `apps/web/src/components/sidebar.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-pinned-screens-lead-group.md`
