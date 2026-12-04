# feat(web): DB-N, phase scope card uses the one no-access line

Spec note for PR #1752, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(web): DB-N, phase scope card uses the one no-access line
- Base branch: `main`
- Size: 5 files changed, 23 insertions(+), 1 deletion(-)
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
- DB-N: phase scope card without access (`apps/web/src/pages/dashboardPhase.test.tsx`)
- shows the one no-access line when the server withholds the scope, and keeps the data line for an empty scope (`apps/web/src/pages/dashboardPhase.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/pages/dashboardPhase.tsx`
Tests:
- `apps/web/src/pages/dashboardPhase.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-03-dbn-phase-scope.md`
- `docs/spec/dashboard-card-width-no-access.md`
