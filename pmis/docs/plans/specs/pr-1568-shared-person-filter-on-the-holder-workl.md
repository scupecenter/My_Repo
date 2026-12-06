# Shared person filter on the holder workload (item 30.5)

Spec note for PR #1568, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Shared person filter on the holder workload (item 30.5)
- Base branch: `main`
- Size: 9 files changed, 107 insertions(+), 5 deletions(-)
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
- en (1): all_people
- ar (1): all_people

## Tests added
- workload person filter (${c.locale}) (`apps/web/e2e/workload-person-filter.spec.ts`)
- item 30.5: the shared person filter narrows the holder workload to one person and clears again (`apps/web/src/pages/phase4b.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/components/PersonFilter.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/pages/Workload.tsx`
Tests:
- `apps/web/e2e/workload-person-filter.spec.ts`
- `apps/web/src/pages/phase4b.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-shared-person-filter.md`
