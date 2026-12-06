# fix(web): S-curve card link opens the weight sets screen, not an empty Settings page

Spec note for PR #1330, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: fix(web): S-curve card link opens the weight sets screen, not an empty Settings page
- Base branch: `main`
- Size: 3 files changed, 7 insertions(+), 1 deletion(-)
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
- none

## Files
Code:
- `apps/web/src/pages/dashboardScurve.tsx`
Tests:
- `apps/web/src/pages/dashboardScurve.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-30-scurve-weights-link.md`
