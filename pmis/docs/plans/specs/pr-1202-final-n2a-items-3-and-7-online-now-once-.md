# FINAL-N2a items 3 and 7: Online now once under Admin, Finance Hub first

Spec note for PR #1202, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: FINAL-N2a items 3 and 7: Online now once under Admin, Finance Hub first
- Base branch: `main`
- Size: 8 files changed, 53 insertions(+), 5 deletions(-)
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
- Navigation: Online now (FINAL-N2a item 3) (`apps/web/src/pages/logs/logs.test.tsx`)
- Online now sits once, under Admin, not under Logs (`apps/web/src/pages/logs/logs.test.tsx`)
- puts each hub first in its menu group (`apps/web/src/pages/logs/logs.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `README_AR.md`
- `apps/web/src/components/navItems.ts`
Tests:
- `apps/web/src/components/navLayout.test.tsx`
- `apps/web/src/components/sidebar.test.tsx`
- `apps/web/src/pages/logs/logs.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-03-pr-1202.md`
