# feat(site): identity, edit and details in one header row (DS-10)

Spec note for PR #1563, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(site): identity, edit and details in one header row (DS-10)
- Base branch: `main`
- Size: 3 files changed, 33 insertions(+), 4 deletions(-)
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
- site header row (${c.locale}, ${w}px) (`apps/web/e2e/site-header-row.spec.ts`)

## Files
Code:
- `apps/web/src/pages/Site.tsx`
Tests:
- `apps/web/e2e/site-header-row.spec.ts`
Docs:
- `docs/changelog-fragments/2026-12-02-ds10-site-header-row.md`
