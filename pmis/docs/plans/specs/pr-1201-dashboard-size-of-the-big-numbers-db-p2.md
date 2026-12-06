# dashboard: size of the big numbers (DB-P2)

Spec note for PR #1201, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: dashboard: size of the big numbers (DB-P2)
- Base branch: `main`
- Size: 11 files changed, 76 insertions(+), 5 deletions(-)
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
- en (5): number_size, size_standard, size_large, size_xlarge, number_size_hint
- ar (5): number_size, size_standard, size_large, size_xlarge, number_size_hint

## Tests added
- none

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/components/DashViewMenu.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/dashPrefs.ts`
- `apps/web/src/pages/Dashboard.tsx`
- `apps/web/src/styles/appearance.css`
Tests:
- `apps/web/src/lib/dashPrefs.test.ts`
- `apps/web/src/pages/dashboardView.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-03-dbp2-number-size.md`
