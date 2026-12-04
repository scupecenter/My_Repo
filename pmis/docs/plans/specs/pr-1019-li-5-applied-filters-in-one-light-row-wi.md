# LI-5: applied filters in one light row with count and Clear all

Spec note for PR #1019, extracted from the diff against its base branch (`feat/ds4-stage2b`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: LI-5: applied filters in one light row with count and Clear all
- Base branch: `feat/ds4-stage2b`
- Size: 7 files changed, 27 insertions(+), 1 deletion(-)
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
- en (1): count
- ar (1): count

## Tests added
- none

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/components/UnifiedFilter.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
Tests:
- `apps/web/src/pages/filterBuilder.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-03-li5-filter-pills.md`
